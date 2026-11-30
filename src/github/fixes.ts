/**
 * PR de correction automatique (US-22, US-23), limitées aux corrections sûres.
 *  - Workflows : épinglage des actions par SHA, `write-all` et permissions absentes
 *    remplacés par `contents: read` — une seule PR `secu-echo/fix-workflows`.
 *  - Dépendances directes : une PR par paquet, `secu-echo/fix-dep-<paquet>`.
 * Jamais de PR pour un secret (il faut le révoquer) ni pour un réglage du dépôt.
 * Les PR ne sont jamais fusionnées automatiquement.
 */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Finding } from '../findings.js';
import { toIssueUnits } from './issues.js';

const execFileAsync = promisify(execFile);

export const WORKFLOW_FIX_BRANCH = 'secu-echo/fix-workflows';
export const GITIGNORE_FIX_BRANCH = 'secu-echo/fix-gitignore';
export const MAX_DEPENDENCY_PRS = 5;

export interface FileChange {
  path: string;
  content: string;
}

/** Accès minimal à l'API GitHub, injectable pour les tests. */
export interface FixApi {
  openPullRequestExists(branch: string): Promise<boolean>;
  /** Crée (ou repositionne) la branche sur la branche par défaut, écrit les fichiers, ouvre la PR ; renvoie son URL. */
  createFixPullRequest(branch: string, changes: FileChange[], title: string, body: string, commitMessage: string): Promise<string>;
  /** SHA du commit d'une action pour une référence (tag ou branche). */
  resolveActionSha(owner: string, repo: string, ref: string): Promise<string>;
}

// ───────────────────────────── Workflows ─────────────────────────────

/** Découpe `owner/repo[/chemin]@ref`. */
export function parseUses(uses: string): { owner: string; repo: string; ref: string; action: string } | undefined {
  const m = /^([\w.-]+)\/([\w.-]+)((?:\/[^@\s]*)?)@([^\s#]+)$/.exec(uses.trim());
  return m ? { owner: m[1]!, repo: m[2]!, ref: m[4]!, action: `${m[1]}/${m[2]}${m[3]}` } : undefined;
}

/**
 * Calcule les nouveaux contenus des workflows à partir des problèmes détectés.
 * Les modifications se font ligne par ligne pour conserver la mise en forme.
 */
export async function planWorkflowFixes(
  findings: Finding[],
  readWorkflow: (file: string) => Promise<string>,
  resolveSha: (owner: string, repo: string, ref: string) => Promise<string>,
): Promise<{ changes: FileChange[]; notes: string[] }> {
  const byFile = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!['SE-WF-ACTION-NOT-PINNED', 'SE-WF-PERMISSIONS-WRITE-ALL', 'SE-WF-PERMISSIONS-MISSING'].includes(f.ruleId)) continue;
    byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
  }
  const changes: FileChange[] = [];
  const notes: string[] = [];
  const shaCache = new Map<string, string>();

  for (const [file, list] of byFile) {
    const original = await readWorkflow(file);
    const lines = original.split('\n');
    // Du bas vers le haut : les insertions ne décalent pas les lignes restant à traiter.
    for (const f of [...list].sort((a, b) => (b.line ?? 0) - (a.line ?? 0))) {
      const idx = (f.line ?? 0) - 1;
      const line = lines[idx];
      if (line === undefined) continue;
      if (f.ruleId === 'SE-WF-ACTION-NOT-PINNED') {
        const target = parseUses(f.detail ?? '');
        if (!target) {
          notes.push(`${file}:${f.line} : « ${f.detail} » non épinglé automatiquement (image docker ou référence inhabituelle).`);
          continue;
        }
        const key = `${target.owner}/${target.repo}@${target.ref}`;
        try {
          const sha = shaCache.get(key) ?? (await resolveSha(target.owner, target.repo, target.ref));
          shaCache.set(key, sha);
          const replaced = line.replace(`${target.action}@${target.ref}`, `${target.action}@${sha}`);
          lines[idx] = /#/.test(replaced) ? replaced : `${replaced} # ${target.ref}`;
        } catch (e) {
          notes.push(`${file}:${f.line} : impossible de résoudre ${key} (${(e as Error).message}).`);
        }
      } else if (f.ruleId === 'SE-WF-PERMISSIONS-WRITE-ALL') {
        const indent = /^(\s*)/.exec(line)?.[1] ?? '';
        lines.splice(idx, 1, `${indent}permissions:`, `${indent}  contents: read`);
      } else {
        const jobsIdx = lines.findIndex((l) => /^jobs\s*:/.test(l));
        if (jobsIdx >= 0) lines.splice(jobsIdx, 0, 'permissions:', '  contents: read', '');
      }
    }
    const content = lines.join('\n');
    if (content !== original) changes.push({ path: file, content });
  }
  return { changes, notes };
}

// ───────────────────────────── Dépendances ─────────────────────────────

export interface DependencyFixPlan {
  branch: string;
  name: string;
  ecosystem: 'npm' | 'Maven';
  from: string;
  to: string;
  file: string;
  vulnIds: string[];
  majorBump: boolean;
}

export function branchForPackage(name: string): string {
  return `secu-echo/fix-dep-${name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')}`;
}

const major = (v: string) => Number.parseInt(v.replace(/^v/, ''), 10);

/** Une dépendance par PR, avec la version qui corrige toutes ses failles connues. */
export function planDependencyFixes(findings: Finding[]): DependencyFixPlan[] {
  const plans: DependencyFixPlan[] = [];
  for (const unit of toIssueUnits(findings.filter((f) => f.family === 'dependency' && f.package))) {
    const pkg = unit.findings[0]!.package!;
    const fixes = unit.findings.map((f) => f.package?.fixed).filter((v): v is string => !!v);
    if (fixes.length === 0) continue;
    const to = fixes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)!;
    plans.push({
      branch: branchForPackage(pkg.name),
      name: pkg.name,
      ecosystem: pkg.ecosystem,
      from: pkg.version,
      to,
      file: unit.findings[0]!.file,
      vulnIds: unit.findings.map((f) => f.package!.vulnId),
      majorBump: major(to) > major(pkg.version),
    });
  }
  return plans;
}

/** Remplace la version d'une dépendance dans un pom.xml (littérale ou propriété du même pom). */
export function bumpPomVersion(xml: string, name: string, to: string): string | undefined {
  const [group, artifact] = name.split(':');
  const block = new RegExp(
    `(<dependency>\\s*(?:(?!</dependency>)[\\s\\S])*?<groupId>\\s*${escape(group!)}\\s*</groupId>(?:(?!</dependency>)[\\s\\S])*?<artifactId>\\s*${escape(artifact!)}\\s*</artifactId>(?:(?!</dependency>)[\\s\\S])*?<version>)\\s*([^<]+?)\\s*(</version>)`,
  );
  const m = block.exec(xml);
  if (!m) return undefined;
  const current = m[2]!;
  const prop = /^\$\{([^}]+)\}$/.exec(current)?.[1];
  if (!prop) return xml.replace(block, `$1${to}$3`);
  const propRe = new RegExp(`(<${escape(prop)}>)\\s*[^<]+?\\s*(</${escape(prop)}>)`);
  return propRe.test(xml) ? xml.replace(propRe, `$1${to}$2`) : undefined;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** La dépendance est-elle déclarée directement dans le package.json du même dossier ? */
export function isDirectNpmDependency(packageJson: string, name: string): boolean {
  try {
    const pkg = JSON.parse(packageJson) as Record<string, Record<string, string> | undefined>;
    return ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => !!pkg[k]?.[name]);
  } catch {
    return false;
  }
}

/** Exécution de npm ; injectable pour les tests. */
export type NpmRunner = (dir: string, args: string[]) => Promise<void>;

export const defaultNpmRunner: NpmRunner = async (dir, args) => {
  await execFileAsync('npm', args, { cwd: dir, timeout: 5 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 });
};

/**
 * Calcule les fichiers modifiés pour monter une dépendance de version.
 * npm : `npm install <paquet>@<version> --package-lock-only --ignore-scripts` (aucun script du projet
 * n'est exécuté), puis les fichiers sont restaurés pour ne pas influencer les autres corrections.
 */
export async function dependencyChanges(root: string, plan: DependencyFixPlan, npm: NpmRunner = defaultNpmRunner): Promise<FileChange[] | string> {
  const dir = path.posix.dirname(plan.file);
  if (plan.ecosystem === 'Maven') {
    const pomPath = plan.file;
    const xml = await readFile(path.join(root, pomPath), 'utf8');
    const updated = bumpPomVersion(xml, plan.name, plan.to);
    return updated && updated !== xml ? [{ path: pomPath, content: updated }] : 'version non déclarée dans ce pom.xml (gérée par un parent ou transitive)';
  }
  const pkgPath = path.posix.join(dir, 'package.json');
  const lockPath = path.posix.join(dir, 'package-lock.json');
  const before = { pkg: await readFile(path.join(root, pkgPath), 'utf8').catch(() => ''), lock: await readFile(path.join(root, lockPath), 'utf8').catch(() => '') };
  if (!isDirectNpmDependency(before.pkg, plan.name)) return 'dépendance transitive : mettez à jour le paquet qui l’utilise, ou ajoutez une entrée « overrides »';
  try {
    await npm(path.join(root, dir), ['install', `${plan.name}@${plan.to}`, '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
    const after = { pkg: await readFile(path.join(root, pkgPath), 'utf8'), lock: await readFile(path.join(root, lockPath), 'utf8').catch(() => '') };
    const changes: FileChange[] = [];
    if (after.pkg !== before.pkg) changes.push({ path: pkgPath, content: after.pkg });
    if (after.lock && after.lock !== before.lock) changes.push({ path: lockPath, content: after.lock });
    return changes.length > 0 ? changes : 'npm n’a rien modifié';
  } catch (e) {
    return `npm install a échoué : ${(e as Error).message.split('\n')[0]}`;
  } finally {
    await writeFile(path.join(root, pkgPath), before.pkg);
    if (before.lock) await writeFile(path.join(root, lockPath), before.lock);
  }
}

// ───────────────────────────── .gitignore (US-24) ─────────────────────────────

/** Le chemin est-il déjà ignoré par les règles .gitignore du dépôt ? */
export async function isGitIgnored(root: string, file: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['check-ignore', '-q', '--no-index', file], { cwd: root });
    return true;
  } catch {
    return false;
  }
}

/**
 * Ajoute au .gitignore racine les fichiers sensibles versionnés (règle SE-SECRET-ENV-FILE,
 * fichiers encore présents dans l'arbre) qui n'y sont pas déjà.
 */
export async function planGitignoreFix(
  root: string,
  findings: Finding[],
  ignoredCheck: (file: string) => Promise<boolean> = (f) => isGitIgnored(root, f),
): Promise<{ change?: FileChange; files: string[] }> {
  const files = [...new Set(findings.filter((f) => f.ruleId === 'SE-SECRET-ENV-FILE' && !f.commit).map((f) => f.file))].sort();
  const missing: string[] = [];
  for (const file of files) if (!(await ignoredCheck(file))) missing.push(file);
  if (missing.length === 0) return { files: [] };
  const current = await readFile(path.join(root, '.gitignore'), 'utf8').catch(() => '');
  const lines = ['# Fichiers sensibles signalés par Secu-Echo', ...missing.map((f) => `/${f}`)];
  const prefix = current === '' ? '' : current.endsWith('\n') ? `${current}\n` : `${current}\n\n`;
  const content = `${prefix}${lines.join('\n')}\n`;
  return { change: { path: '.gitignore', content }, files: missing };
}

// ───────────────────────────── Orchestration ─────────────────────────────

export interface FixResult {
  opened: string[];
  skipped: string[];
}

export interface FixOptions {
  root: string;
  findings: Finding[];
  /** Les workflows ne peuvent être modifiés qu'avec un jeton personnel (droit « workflow »). */
  canEditWorkflows: boolean;
  runUrl: string;
  npm?: NpmRunner;
  /** Test « déjà ignoré par git » ; injectable pour les tests. */
  isIgnored?: (file: string) => Promise<boolean>;
}

const FOOTER = (runUrl: string) =>
  `\n\n---\nPR ouverte automatiquement par Secu-Echo à partir de l'analyse ${runUrl}. Elle n'est jamais fusionnée automatiquement : relisez-la et vérifiez que la CI passe.`;

export async function openFixPullRequests(api: FixApi, opts: FixOptions): Promise<FixResult> {
  const result: FixResult = { opened: [], skipped: [] };

  // Workflows
  const wfFindings = opts.findings.filter((f) => f.family === 'workflow');
  if (wfFindings.length > 0) {
    if (!opts.canEditWorkflows) {
      result.skipped.push('workflows : fournissez « admin-token » (droit workflow) pour recevoir une PR de correction');
    } else if (await api.openPullRequestExists(WORKFLOW_FIX_BRANCH)) {
      result.skipped.push(`workflows : PR ${WORKFLOW_FIX_BRANCH} déjà ouverte`);
    } else {
      const { changes, notes } = await planWorkflowFixes(
        wfFindings,
        (file) => readFile(path.join(opts.root, file), 'utf8'),
        (o, r, ref) => api.resolveActionSha(o, r, ref),
      );
      result.skipped.push(...notes);
      if (changes.length > 0) {
        const body = [
          'Corrections de sécurité des workflows GitHub Actions :',
          '- actions tierces **épinglées par SHA** (la version d’origine est gardée en commentaire) ;',
          '- `permissions: write-all` et permissions absentes remplacées par **`contents: read`**.',
          '',
          '⚠️ Si un job a besoin d’autres droits (publier une release, commenter une PR…), ajoutez-les **dans ce job** avant de fusionner.',
          '',
          `Fichiers : ${changes.map((c) => `\`${c.path}\``).join(', ')}`,
        ].join('\n');
        result.opened.push(
          await api.createFixPullRequest(WORKFLOW_FIX_BRANCH, changes, 'Secu-Echo : sécurisation des workflows', body + FOOTER(opts.runUrl), 'ci: sécurise les workflows (Secu-Echo)'),
        );
      }
    }
  }

  // .gitignore
  const gitignore = await planGitignoreFix(opts.root, opts.findings, opts.isIgnored);
  if (gitignore.change) {
    if (await api.openPullRequestExists(GITIGNORE_FIX_BRANCH)) {
      result.skipped.push(`.gitignore : PR ${GITIGNORE_FIX_BRANCH} déjà ouverte`);
    } else {
      const body = [
        `Ajoute au \`.gitignore\` les fichiers sensibles actuellement versionnés : ${gitignore.files.map((f) => `\`${f}\``).join(', ')}.`,
        '',
        '⚠️ **Cette PR ne suffit pas** : le `.gitignore` empêche seulement de les commiter à nouveau.',
        '1. Retirez-les du dépôt sans les supprimer de votre disque : `git rm --cached ' + gitignore.files.join(' ') + '`.',
        '2. **Révoquez** les secrets qu’ils contiennent : ils restent lisibles dans l’historique git.',
        '3. Fournissez plutôt un fichier `.env.example` sans valeurs.',
      ].join('\n');
      result.opened.push(
        await api.createFixPullRequest(GITIGNORE_FIX_BRANCH, [gitignore.change], 'Secu-Echo : ignorer les fichiers sensibles', body + FOOTER(opts.runUrl), 'chore: ignore les fichiers sensibles (Secu-Echo)'),
      );
    }
  }

  // Dépendances
  let count = 0;
  for (const plan of planDependencyFixes(opts.findings)) {
    if (count >= MAX_DEPENDENCY_PRS) {
      result.skipped.push(`${plan.name} : limite de ${MAX_DEPENDENCY_PRS} PR de dépendances par analyse atteinte`);
      continue;
    }
    if (await api.openPullRequestExists(plan.branch)) {
      result.skipped.push(`${plan.name} : PR ${plan.branch} déjà ouverte`);
      continue;
    }
    const changes = await dependencyChanges(opts.root, plan, opts.npm);
    if (typeof changes === 'string') {
      result.skipped.push(`${plan.name} : ${changes}`);
      continue;
    }
    const body = [
      `Monte **${plan.name}** de \`${plan.from}\` à \`${plan.to}\`, version qui corrige ${plan.vulnIds.length} faille(s) connue(s) : ${plan.vulnIds.join(', ')}.`,
      ...(plan.majorBump ? ['', '⚠️ **Changement de version majeure** : vérifiez les notes de version et les changements incompatibles.'] : []),
    ].join('\n');
    result.opened.push(
      await api.createFixPullRequest(plan.branch, changes, `Secu-Echo : ${plan.name} ${plan.from} → ${plan.to}`, body + FOOTER(opts.runUrl), `fix(deps): ${plan.name} ${plan.to} (Secu-Echo)`),
    );
    count++;
  }
  return result;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Octokit générique (octokit.request) */
type RequestFn = (route: string, params?: Record<string, unknown>) => Promise<{ status: number; data: any }>;

/** Adaptateur Octokit → FixApi. */
export function octokitFixApi(request: RequestFn, owner: string, repo: string, defaultBranch: string): FixApi {
  const base = { owner, repo };
  return {
    async openPullRequestExists(branch) {
      const { data } = await request('GET /repos/{owner}/{repo}/pulls', { ...base, state: 'open', head: `${owner}:${branch}` });
      return (data as unknown[]).length > 0;
    },
    async resolveActionSha(o, r, ref) {
      const { data } = await request('GET /repos/{owner}/{repo}/commits/{ref}', { owner: o, repo: r, ref });
      return data.sha as string;
    },
    async createFixPullRequest(branch, changes, title, body, commitMessage) {
      const { data: head } = await request('GET /repos/{owner}/{repo}/git/ref/{ref}', { ...base, ref: `heads/${defaultBranch}` });
      try {
        await request('POST /repos/{owner}/{repo}/git/refs', { ...base, ref: `refs/heads/${branch}`, sha: head.object.sha });
      } catch (e) {
        if ((e as { status?: number }).status !== 422) throw e;
        await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ...base, ref: `heads/${branch}`, sha: head.object.sha, force: true });
      }
      for (const change of changes) {
        let sha: string | undefined;
        try {
          sha = (await request('GET /repos/{owner}/{repo}/contents/{path}', { ...base, path: change.path, ref: branch })).data.sha;
        } catch {
          sha = undefined;
        }
        await request('PUT /repos/{owner}/{repo}/contents/{path}', {
          ...base,
          path: change.path,
          branch,
          sha,
          message: commitMessage,
          content: Buffer.from(change.content, 'utf8').toString('base64'),
        });
      }
      const { data: pr } = await request('POST /repos/{owner}/{repo}/pulls', { ...base, head: branch, base: defaultBranch, title, body });
      return pr.html_url as string;
    },
  };
}
