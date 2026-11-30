/**
 * Test générique des règles : pour chaque fichier de rules/, chaque cas positif
 * doit être détecté et aucun cas négatif ne doit l'être.
 *
 * Le marqueur « «» » coupe les secrets factices dans le dépôt (pour ne pas
 * déclencher la push protection de GitHub ni notre propre analyse) ; il est
 * retiré ici, juste avant le test.
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDetector } from '../src/rules/engine.js';
import { loadRules, RuleValidationError } from '../src/rules/loader.js';
import type { RuleTestCase } from '../src/rules/schema.js';

const SPLIT = '«»';
const toInput = (c: RuleTestCase) =>
  typeof c === 'string'
    ? { path: 'exemple.txt', content: c.replaceAll(SPLIT, '') }
    : { path: c.file, content: c.content.replaceAll(SPLIT, '') };

const rules = await loadRules();

describe('règles livrées', () => {
  it('contient les familles attendues', () => {
    const families = new Set(rules.map((r) => r.family));
    expect(families).toEqual(new Set(['secret', 'sast', 'workflow']));
    expect(rules.length).toBeGreaterThanOrEqual(25);
  });

  for (const rule of rules) {
    describe(rule.id, () => {
      rule.tests.positive.forEach((c, i) => {
        it(`détecte le cas positif n°${i + 1}`, () => {
          expect(runDetector(rule, toInput(c)).length).toBeGreaterThan(0);
        });
      });
      rule.tests.negative.forEach((c, i) => {
        it(`ignore le cas négatif n°${i + 1}`, () => {
          expect(runDetector(rule, toInput(c))).toEqual([]);
        });
      });
    });
  }
});

describe('validation des règles', () => {
  async function dirWith(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'se-rules-'));
    for (const [name, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await writeFile(path.join(dir, name), content);
    }
    return dir;
  }
  const valid = `id: SE-TEST-A
family: sast
severity: faible
title: T
detector: { type: regex, pattern: 'x' }
recommendation: R
tests: { positive: ['x'], negative: ['y'] }
`;

  it('accepte une règle valide', async () => {
    expect(await loadRules(await dirWith({ 'a.yml': valid }))).toHaveLength(1);
  });

  it('refuse une règle sans cas de test négatif', async () => {
    const dir = await dirWith({ 'a.yml': valid.replace("negative: ['y']", 'negative: []') });
    await expect(loadRules(dir)).rejects.toThrow(/au moins un cas de test négatif/);
  });

  it('refuse un champ obligatoire manquant', async () => {
    const dir = await dirWith({ 'a.yml': valid.replace('recommendation: R\n', '') });
    await expect(loadRules(dir)).rejects.toThrow(RuleValidationError);
  });

  it('refuse un identifiant en double', async () => {
    const dir = await dirWith({ 'a.yml': valid, 'sous/b.yml': valid });
    await expect(loadRules(dir)).rejects.toThrow(/en double/);
  });

  it('refuse une expression régulière invalide', async () => {
    const dir = await dirWith({ 'a.yml': valid.replace("pattern: 'x'", "pattern: '(x'") });
    await expect(loadRules(dir)).rejects.toThrow(/motif regex incorrect/);
  });
});
