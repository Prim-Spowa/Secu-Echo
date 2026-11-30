/**
 * Lecture et application du fichier de configuration `.secu-echo.yml`
 * placé à la racine du dépôt analysé.
 *
 * Exemple :
 *   exclude:
 *     - "test/fixtures/**"
 *   ignore:
 *     - rule: SE-SAST-TS-EVAL
 *       path: "src/legacy/**"
 *       reason: "Code legacy isolé, réécriture prévue au T1"
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import picomatch from 'picomatch';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Finding } from './findings.js';

const IgnoreSchema = z.object({
  rule: z.string().min(1),
  path: z.string().min(1).optional(),
  reason: z.string().trim().min(1, 'une justification (reason) est obligatoire'),
});

export const ConfigSchema = z
  .object({
    exclude: z.array(z.string().min(1)).default([]),
    ignore: z.array(IgnoreSchema).default([]),
  })
  .strict();

export type Config = z.infer<typeof ConfigSchema>;
export type IgnoreEntry = z.infer<typeof IgnoreSchema>;

/** Chemins toujours exclus de l'analyse. */
export const DEFAULT_EXCLUDES = ['**/node_modules/**', '.git/**', '**/dist/**', '**/target/**', '**/*.min.js'];

export interface LoadedConfig {
  config: Config;
  /** Message d'erreur si le fichier existe mais est invalide. */
  error?: string;
}

/**
 * Charge la configuration. Un fichier absent donne la configuration par défaut ;
 * un fichier invalide aussi, avec un message d'erreur reporté dans le rapport.
 */
export async function loadConfig(root: string, configPath = '.secu-echo.yml'): Promise<LoadedConfig> {
  const empty: Config = { exclude: [], ignore: [] };
  let raw: string;
  try {
    raw = await readFile(path.join(root, configPath), 'utf8');
  } catch {
    return { config: empty };
  }
  try {
    const parsed = ConfigSchema.safeParse(parse(raw) ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`).join(' ; ');
      return { config: empty, error: `Configuration ${configPath} invalide : ${msg}` };
    }
    return { config: parsed.data };
  } catch (e) {
    return { config: empty, error: `Configuration ${configPath} illisible : ${(e as Error).message}` };
  }
}

/** Construit un prédicat « ce chemin est-il exclu ? ». */
export function buildExcluder(config: Config): (file: string) => boolean {
  const matcher = picomatch([...DEFAULT_EXCLUDES, ...config.exclude], { dot: true });
  return (file: string) => matcher(file.split(path.sep).join('/'));
}

export interface FilterResult {
  active: Finding[];
  ignored: Array<{ finding: Finding; reason: string }>;
}

/** Sépare les problèmes actifs des problèmes exclus ou ignorés. */
export function applyConfig(findings: Finding[], config: Config): FilterResult {
  const isExcluded = buildExcluder(config);
  const ignoreMatchers = config.ignore.map((entry) => ({
    entry,
    match: entry.path ? picomatch(entry.path, { dot: true }) : () => true,
  }));
  const result: FilterResult = { active: [], ignored: [] };
  for (const f of findings) {
    if (isExcluded(f.file)) continue;
    const hit = ignoreMatchers.find((m) => m.entry.rule === f.ruleId && m.match(f.file));
    if (hit) result.ignored.push({ finding: f, reason: hit.entry.reason });
    else result.active.push(f);
  }
  return result;
}
