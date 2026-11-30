/**
 * Extraction des dépendances npm.
 *  - `package-lock.json` (v1, v2, v3) : versions exactes, dépendances transitives comprises ;
 *  - sans lockfile : `package.json` avec des versions approximatives (borne basse de la plage).
 */
import path from 'node:path';
import type { FileInput } from '../../rules/engine.js';

export interface DeclaredPackage {
  name: string;
  version: string;
  /** Fichier où la dépendance est déclarée. */
  file: string;
}

export interface NpmExtraction {
  packages: DeclaredPackage[];
  /** package.json analysés sans lockfile (versions approximatives). */
  approximate: string[];
}

/** Nom du paquet à partir d'une clé `node_modules/...` d'un lockfile v2/v3. */
export function packageNameFromPath(key: string): string | undefined {
  const idx = key.lastIndexOf('node_modules/');
  return idx < 0 ? undefined : key.slice(idx + 'node_modules/'.length);
}

interface LockV1Dep {
  version?: string;
  dependencies?: Record<string, LockV1Dep>;
}

export function parseLockfile(content: string, file: string): DeclaredPackage[] {
  const lock = JSON.parse(content) as {
    packages?: Record<string, { version?: string; link?: boolean; name?: string }>;
    dependencies?: Record<string, LockV1Dep>;
  };
  const out: DeclaredPackage[] = [];
  if (lock.packages) {
    for (const [key, entry] of Object.entries(lock.packages)) {
      if (!key || entry.link || !entry.version) continue;
      const name = entry.name ?? packageNameFromPath(key);
      if (name) out.push({ name, version: entry.version, file });
    }
    return out;
  }
  const walk = (deps: Record<string, LockV1Dep> | undefined) => {
    for (const [name, d] of Object.entries(deps ?? {})) {
      if (d.version && /^\d/.test(d.version)) out.push({ name, version: d.version, file });
      walk(d.dependencies);
    }
  };
  walk(lock.dependencies);
  return out;
}

/** Borne basse d'une plage semver simple (^1.2.3 → 1.2.3) ; `undefined` si non exploitable. */
export function minVersion(range: string): string | undefined {
  const m = /^\s*(?:[\^~]|>=|=)?\s*v?(\d+(?:\.\d+){0,2}(?:-[\w.]+)?)\s*$/.exec(range);
  if (!m) return undefined;
  const parts = m[1]!.split('-')[0]!.split('.');
  while (parts.length < 3) parts.push('0');
  const pre = m[1]!.includes('-') ? `-${m[1]!.split('-').slice(1).join('-')}` : '';
  return parts.join('.') + pre;
}

export function parsePackageJson(content: string, file: string): DeclaredPackage[] {
  const pkg = JSON.parse(content) as Record<string, Record<string, string> | undefined>;
  const out: DeclaredPackage[] = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(pkg[field] ?? {})) {
      const version = minVersion(range);
      if (version) out.push({ name, version, file });
    }
  }
  return out;
}

export function extractNpm(files: FileInput[]): NpmExtraction {
  const byDir = new Map<string, { lock?: FileInput; pkg?: FileInput }>();
  for (const f of files) {
    const base = path.posix.basename(f.path);
    if (base !== 'package-lock.json' && base !== 'package.json') continue;
    const dir = path.posix.dirname(f.path);
    const entry = byDir.get(dir) ?? {};
    if (base === 'package-lock.json') entry.lock = f;
    else entry.pkg = f;
    byDir.set(dir, entry);
  }
  const result: NpmExtraction = { packages: [], approximate: [] };
  for (const { lock, pkg } of byDir.values()) {
    try {
      if (lock) result.packages.push(...parseLockfile(lock.content, lock.path));
      else if (pkg) {
        const deps = parsePackageJson(pkg.content, pkg.path);
        if (deps.length > 0) {
          result.packages.push(...deps);
          result.approximate.push(pkg.path);
        }
      }
    } catch {
      // JSON invalide : fichier ignoré
    }
  }
  return result;
}
