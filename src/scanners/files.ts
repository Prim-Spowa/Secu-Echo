/**
 * Liste et lecture des fichiers à analyser.
 * On analyse les fichiers suivis par git (ce qui est réellement publié) ;
 * hors dépôt git, on parcourt le dossier.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FileInput } from '../rules/engine.js';

const execFileAsync = promisify(execFile);

/** Taille maximale d'un fichier analysé (au-delà : fichier généré ou binaire probable). */
export const MAX_FILE_SIZE = 1024 * 1024;

async function gitFiles(root: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
    return stdout.split('\0').filter(Boolean);
  } catch {
    return undefined;
  }
}

async function walk(root: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(root, rel), { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(root, child)));
    else if (e.isFile()) out.push(child);
  }
  return out;
}

/** Un contenu est considéré comme binaire s'il contient un octet nul dans ses 8 premiers Ko. */
export function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8192).includes(0);
}

/**
 * Renvoie les fichiers texte du dépôt, hors exclusions.
 * @param isExcluded prédicat d'exclusion (configuration + exclusions par défaut)
 */
export async function listFiles(root: string, isExcluded: (file: string) => boolean): Promise<string[]> {
  const files = (await gitFiles(root)) ?? (await walk(root));
  return files.filter((f) => !isExcluded(f)).sort();
}

/** Lit les fichiers texte (binaires et fichiers trop gros ignorés). */
export async function readFiles(root: string, files: string[]): Promise<FileInput[]> {
  const out: FileInput[] = [];
  for (const file of files) {
    const full = path.join(root, file);
    try {
      const s = await stat(full);
      if (!s.isFile() || s.size > MAX_FILE_SIZE) continue;
      const buf = await readFile(full);
      if (isBinary(buf)) continue;
      out.push({ path: file, content: buf.toString('utf8') });
    } catch {
      // fichier supprimé ou lien cassé : ignoré
    }
  }
  return out;
}
