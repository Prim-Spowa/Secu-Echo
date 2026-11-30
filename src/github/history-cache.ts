/**
 * Mémorise le dernier commit dont l'historique a été analysé, grâce au cache
 * GitHub Actions. Premier passage (ou cache expiré après 7 jours sans usage) :
 * tout l'historique. Passages suivants : seulement les nouveaux commits.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CACHE_PREFIX = 'secu-echo-history-';

/** Fonctions de cache injectables (production : @actions/cache). */
export interface CacheApi {
  restoreCache(paths: string[], primaryKey: string, restoreKeys?: string[]): Promise<string | undefined>;
  saveCache(paths: string[], key: string): Promise<number>;
}

async function commitExists(root: string, sha: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: root });
    return true;
  } catch {
    return false;
  }
}

/**
 * Détermine la plage d'historique à analyser.
 * @returns `all` si aucun passage précédent exploitable, sinon `<sha>..HEAD`.
 */
export async function resolveHistoryRange(root: string, stateDir: string, cache: CacheApi): Promise<'all' | string> {
  const marker = path.join(stateDir, 'last-commit');
  try {
    const hit = await cache.restoreCache([stateDir], `${CACHE_PREFIX}none`, [CACHE_PREFIX]);
    if (!hit) return 'all';
    const last = (await readFile(marker, 'utf8')).trim();
    if (/^[0-9a-f]{40}$/.test(last) && (await commitExists(root, last))) return `${last}..HEAD`;
  } catch {
    // cache indisponible (exécution locale…) : analyse complète
  }
  return 'all';
}

/** Enregistre le commit analysé pour le prochain passage. */
export async function saveHistoryState(stateDir: string, headSha: string, runId: string, cache: CacheApi): Promise<void> {
  await mkdir(stateDir, { recursive: true });
  await writeFile(path.join(stateDir, 'last-commit'), headSha);
  // Les clés de cache sont immuables : une clé unique par exécution.
  await cache.saveCache([stateDir], `${CACHE_PREFIX}${headSha}-${runId}`);
}
