/**
 * Chargement et validation des règles YAML.
 *
 * Les règles sont lues au moment de l'exécution depuis le dossier `rules/`
 * de l'action : GitHub télécharge le dépôt complet de l'action sur le runner,
 * le dossier est donc toujours disponible à côté de `dist/`.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { RuleSchema, type Rule } from './schema.js';

/**
 * Dossier `rules/` par défaut : on remonte depuis ce module (src/rules en dev,
 * dist/ une fois compilé) jusqu'à la racine de l'action, repérée par `action.yml`.
 */
export function defaultRulesDir(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    if (existsSync(path.join(dir, 'action.yml'))) return path.join(dir, 'rules');
    dir = path.dirname(dir);
  }
  throw new Error("Dossier rules/ introuvable : action.yml n'a pas été trouvé au-dessus du module");
}

async function listYaml(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listYaml(full)));
    else if (/\.ya?ml$/.test(e.name)) out.push(full);
  }
  return out.sort();
}

export class RuleValidationError extends Error {}

/**
 * Charge toutes les règles d'un dossier. Lève une `RuleValidationError`
 * explicite si une règle est invalide ou si un identifiant est en double.
 */
export async function loadRules(dir = defaultRulesDir()): Promise<Rule[]> {
  const files = await listYaml(dir);
  const rules: Rule[] = [];
  const ids = new Map<string, string>();
  for (const file of files) {
    const rel = path.relative(dir, file);
    const parsed = RuleSchema.safeParse(parse(await readFile(file, 'utf8')));
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`).join(' ; ');
      throw new RuleValidationError(`Règle invalide ${rel} → ${msg}`);
    }
    const rule = parsed.data;
    if (rule.detector.type === 'regex') {
      try {
        new RegExp(rule.detector.pattern, rule.detector.flags);
      } catch (e) {
        throw new RuleValidationError(`Règle invalide ${rel} → motif regex incorrect : ${(e as Error).message}`);
      }
    }
    const previous = ids.get(rule.id);
    if (previous) throw new RuleValidationError(`Identifiant ${rule.id} en double (${previous} et ${rel})`);
    ids.set(rule.id, rel);
    rules.push(rule);
  }
  return rules;
}
