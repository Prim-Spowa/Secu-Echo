/**
 * Extraction des dépendances Maven.
 *  - Avec Maven disponible : `mvn dependency:list` donne les versions réellement
 *    résolues, y compris celles imposées par le parent Spring Boot et les transitives.
 *  - Sinon : lecture du `pom.xml` (versions explicites et propriétés ${…}), approximative.
 *
 * Attention : `mvn` exécute les plugins déclarés par le projet analysé (le même
 * code que son build). L'entrée `resolve-maven: false` permet de le désactiver.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FileInput } from '../../rules/engine.js';
import type { DeclaredPackage } from './npm.js';

const execFileAsync = promisify(execFile);

export interface MavenExtraction {
  packages: DeclaredPackage[];
  /** pom.xml lus sans Maven (versions approximatives). */
  approximate: string[];
  /** Raisons pour lesquelles Maven n'a pas pu être utilisé. */
  errors: string[];
}

/** Exécute Maven ; injectable pour les tests. Renvoie le contenu du fichier de sortie. */
export type MavenRunner = (pomDir: string) => Promise<string>;

/** pom.xml « racines » : ceux qui ne sont pas dans le sous-dossier d'un autre pom (modules). */
export function rootPoms(poms: string[]): string[] {
  const dirs = poms.map((p) => path.posix.dirname(p));
  return poms.filter((p, i) => {
    const d = dirs[i]!;
    return !dirs.some((other, j) => j !== i && (other === '.' ? d !== '.' : d.startsWith(`${other}/`)));
  });
}

/** Lignes `groupe:artefact:type[:classifier]:version:portée` de `dependency:list`. */
export function parseDependencyList(output: string, file: string): DeclaredPackage[] {
  const out: DeclaredPackage[] = [];
  const seen = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const parts = line.trim().split(' ')[0]?.split(':') ?? [];
    if (parts.length < 5) continue;
    const [group, artifact] = parts;
    const version = parts[parts.length - 2]!;
    if (!group || !artifact || !/^\d/.test(version)) continue;
    const name = `${group}:${artifact}`;
    if (seen.has(`${name}@${version}`)) continue;
    seen.add(`${name}@${version}`);
    out.push({ name, version, file });
  }
  return out;
}

const tag = (xml: string, name: string) => new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`).exec(xml)?.[1];

/** Lecture simplifiée d'un pom.xml : dépendances avec version explicite ou propriété résolue. */
export function parsePom(xml: string, file: string): DeclaredPackage[] {
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '');
  const props = new Map<string, string>();
  const propsBlock = /<properties>([\s\S]*?)<\/properties>/.exec(clean)?.[1] ?? '';
  for (const m of propsBlock.matchAll(/<([\w.-]+)>\s*([^<]+?)\s*<\/\1>/g)) props.set(m[1]!, m[2]!);
  const projectVersion = tag(clean.replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<dependencies>[\s\S]*/, ''), 'version');
  if (projectVersion) props.set('project.version', projectVersion);
  const resolve = (v: string) => v.replace(/\$\{([^}]+)\}/g, (all, k: string) => props.get(k) ?? all);

  const out: DeclaredPackage[] = [];
  // Parent Spring Boot : porte la version de tout le framework
  const parent = /<parent>([\s\S]*?)<\/parent>/.exec(clean)?.[1];
  if (parent && tag(parent, 'artifactId') === 'spring-boot-starter-parent' && tag(parent, 'groupId') === 'org.springframework.boot') {
    const pv = tag(parent, 'version');
    if (pv && /^\d/.test(pv)) out.push({ name: 'org.springframework.boot:spring-boot-starter-parent', version: pv, file });
  }
  for (const m of clean.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const block = m[1]!;
    const group = tag(block, 'groupId');
    const artifact = tag(block, 'artifactId');
    const raw = tag(block, 'version');
    if (!group || !artifact || !raw) continue;
    const version = resolve(raw);
    if (version.includes('${') || !/^\d/.test(version)) continue;
    out.push({ name: `${resolve(group)}:${resolve(artifact)}`, version, file });
  }
  return out;
}

/** Lance `mvn dependency:list` dans le dossier du pom. */
export function defaultMavenRunner(root: string): MavenRunner {
  return async (pomDir: string) => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'se-mvn-'));
    const outFile = path.join(tmp, 'deps.txt');
    try {
      await execFileAsync(
        'mvn',
        ['-q', '-B', 'dependency:list', `-DoutputFile=${outFile}`, '-DappendOutput=true', '-DexcludeTransitive=false'],
        { cwd: path.join(root, pomDir), timeout: 5 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 },
      );
      return await readFile(outFile, 'utf8');
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  };
}

export async function extractMaven(files: FileInput[], runner?: MavenRunner): Promise<MavenExtraction> {
  const poms = files.filter((f) => path.posix.basename(f.path) === 'pom.xml');
  const result: MavenExtraction = { packages: [], approximate: [], errors: [] };
  const roots = new Set(rootPoms(poms.map((p) => p.path)));

  for (const pom of poms) {
    if (!roots.has(pom.path)) continue;
    if (runner) {
      try {
        const output = await runner(path.posix.dirname(pom.path));
        const deps = parseDependencyList(output, pom.path);
        if (deps.length > 0) {
          result.packages.push(...deps);
          continue;
        }
      } catch (e) {
        result.errors.push(`${pom.path} : ${(e as Error).message.split('\n')[0]}`);
      }
    }
    // Repli : lecture du pom racine et de ses modules
    for (const p of poms) {
      const dir = path.posix.dirname(pom.path);
      if (p.path === pom.path || dir === '.' || p.path.startsWith(`${dir}/`)) {
        result.packages.push(...parsePom(p.content, p.path));
        result.approximate.push(p.path);
      }
    }
  }
  result.approximate = [...new Set(result.approximate)];
  return result;
}
