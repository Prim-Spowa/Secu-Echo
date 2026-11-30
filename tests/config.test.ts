import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyConfig, buildExcluder, loadConfig } from '../src/config.js';
import { dedupe, fingerprint, isAtLeast, normalizeLine, sortFindings, type Finding } from '../src/findings.js';

async function repoWithConfig(content?: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'se-cfg-'));
  if (content !== undefined) await writeFile(path.join(dir, '.secu-echo.yml'), content);
  return dir;
}

const finding = (over: Partial<Finding> = {}): Finding => ({
  ruleId: 'SE-SAST-TS-EVAL',
  family: 'sast',
  severity: 'eleve',
  title: 't',
  file: 'src/app.ts',
  line: 3,
  sensitive: false,
  recommendation: 'r',
  fingerprint: 'abc',
  ...over,
});

describe('loadConfig', () => {
  it('renvoie la configuration par défaut sans fichier', async () => {
    expect(await loadConfig(await repoWithConfig())).toEqual({ config: { exclude: [], ignore: [] } });
  });

  it('lit une configuration valide', async () => {
    const dir = await repoWithConfig('exclude: ["test/fixtures/**"]\nignore:\n  - rule: SE-X\n    reason: legacy\n');
    const { config, error } = await loadConfig(dir);
    expect(error).toBeUndefined();
    expect(config.exclude).toEqual(['test/fixtures/**']);
    expect(config.ignore[0]?.reason).toBe('legacy');
  });

  it('refuse un problème ignoré sans justification', async () => {
    const dir = await repoWithConfig('ignore:\n  - rule: SE-X\n');
    const { config, error } = await loadConfig(dir);
    expect(error).toMatch(/invalide/);
    expect(config).toEqual({ exclude: [], ignore: [] });
  });

  it('refuse une justification vide et une clé inconnue', async () => {
    expect((await loadConfig(await repoWithConfig('ignore:\n  - rule: SE-X\n    reason: "  "\n'))).error).toMatch(/justification/);
    expect((await loadConfig(await repoWithConfig('inconnu: 1\n'))).error).toMatch(/invalide/);
  });

  it('signale un YAML illisible', async () => {
    expect((await loadConfig(await repoWithConfig('exclude: [\n'))).error).toMatch(/illisible/);
  });
});

describe('applyConfig', () => {
  it('exclut les chemins configurés et par défaut', () => {
    const isExcluded = buildExcluder({ exclude: ['test/fixtures/**'], ignore: [] });
    expect(isExcluded('test/fixtures/a.ts')).toBe(true);
    expect(isExcluded('web/node_modules/x/index.js')).toBe(true);
    expect(isExcluded('src/app.ts')).toBe(false);
  });

  it('sépare problèmes actifs et ignorés (avec justification)', () => {
    const findings = [finding(), finding({ file: 'src/legacy/old.ts', fingerprint: 'b' }), finding({ file: 'test/fixtures/x.ts' })];
    const res = applyConfig(findings, {
      exclude: ['test/fixtures/**'],
      ignore: [{ rule: 'SE-SAST-TS-EVAL', path: 'src/legacy/**', reason: 'réécriture prévue' }],
    });
    expect(res.active.map((f) => f.file)).toEqual(['src/app.ts']);
    expect(res.ignored).toEqual([{ finding: findings[1], reason: 'réécriture prévue' }]);
  });

  it('ignore une règle sur tout le dépôt si path est absent', () => {
    const res = applyConfig([finding()], { exclude: [], ignore: [{ rule: 'SE-SAST-TS-EVAL', reason: 'ok' }] });
    expect(res.active).toEqual([]);
  });
});

describe('findings', () => {
  it("l'empreinte est stable et indépendante de la ligne", () => {
    expect(fingerprint('R', 'a.ts', normalizeLine('  eval( x )  '))).toBe(fingerprint('R', 'a.ts', 'eval( x )'));
    expect(fingerprint('R', 'a.ts', 'x')).not.toBe(fingerprint('R', 'b.ts', 'x'));
  });

  it('trie par gravité puis fichier et dédoublonne', () => {
    const list = [finding({ severity: 'faible', fingerprint: '1' }), finding({ severity: 'critique', fingerprint: '2' }), finding({ fingerprint: '2' })];
    expect(sortFindings(list).map((f) => f.severity)).toEqual(['critique', 'eleve', 'faible']);
    expect(dedupe(list)).toHaveLength(2);
    expect(isAtLeast('critique', 'eleve')).toBe(true);
    expect(isAtLeast('moyen', 'eleve')).toBe(false);
  });
});
