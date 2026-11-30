/**
 * Détection des secrets dans l'historique git.
 *
 * On lit `git log -p` en flux (sans tout charger en mémoire) et on n'analyse
 * que les lignes AJOUTÉES par chaque commit. Un secret ajouté puis supprimé
 * reste ainsi détecté, avec le commit où il est apparu.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Finding } from '../findings.js';
import { runDetector, ruleAppliesTo, type RawMatch } from '../rules/engine.js';
import type { Rule } from '../rules/schema.js';
import { secretFinding } from './secrets.js';

const COMMIT_MARK = '__SECU_ECHO_COMMIT__';

export interface HistoryScanOptions {
  /** `all` = tout l'historique ; sinon une plage git (ex. `abc123..HEAD`). */
  range: 'all' | string;
  isExcluded: (file: string) => boolean;
  /** Valeurs déjà trouvées dans l'arbre actuel : pas de doublon. */
  knownValues: Set<string>;
  /** Fichiers interdits déjà signalés dans l'arbre actuel (`<ruleId>:<fichier>`). */
  knownFiles?: Set<string>;
}

export interface HistoryScanResult {
  findings: Finding[];
  values: Set<string>;
  commitsScanned: number;
}

/** Arguments `git log` correspondant à la plage demandée. */
export function gitLogArgs(range: string): string[] {
  const base = ['log', '-p', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', `--format=${COMMIT_MARK}%H`];
  return range === 'all' ? [...base, '--all'] : [...base, range];
}

/**
 * Analyse un flux `git log -p` (exposé séparément pour les tests).
 * @param lines lignes du flux, dans l'ordre
 */
export async function scanLogStream(
  lines: AsyncIterable<string>,
  rules: Rule[],
  opts: Omit<HistoryScanOptions, 'range'>,
): Promise<HistoryScanResult> {
  const secretRules = rules.filter((r) => r.family === 'secret');
  const lineRules = secretRules.filter((r) => r.detector.type === 'regex');
  const fileRules = secretRules.filter((r) => r.detector.type === 'filename');

  // Un secret = une valeur ; on garde la première apparition rencontrée.
  // git log liste du plus récent au plus ancien : on écrase donc jusqu'au plus ancien.
  const byValue = new Map<string, { match: RawMatch; commit: string }>();
  const fileHits = new Map<string, { match: RawMatch; commit: string }>();
  let commit = '';
  let file: string | undefined;
  let lineNo = 0;
  let commits = 0;

  for await (const raw of lines) {
    if (raw.startsWith(COMMIT_MARK)) {
      commit = raw.slice(COMMIT_MARK.length).trim();
      commits++;
      file = undefined;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4);
      file = target === '/dev/null' ? undefined : target.replace(/^b\//, '');
      if (file && opts.isExcluded(file)) file = undefined;
      if (file) {
        for (const rule of fileRules) {
          const key = `${rule.id}:${file}`;
          if (opts.knownFiles?.has(key)) continue;
          for (const m of runDetector(rule, { path: file, content: '' })) fileHits.set(key, { match: m, commit });
        }
      }
      continue;
    }
    if (raw.startsWith('@@')) {
      const h = /\+(\d+)/.exec(raw);
      lineNo = h ? Number(h[1]) : 0;
      continue;
    }
    if (!file || !raw.startsWith('+') || raw.startsWith('+++')) continue;
    const text = raw.slice(1);
    const currentFile = file;
    for (const rule of lineRules) {
      if (!ruleAppliesTo(rule, currentFile)) continue;
      for (const m of runDetector(rule, { path: currentFile, content: text })) {
        if (!m.value || opts.knownValues.has(m.value)) continue;
        byValue.set(m.value, { match: { ...m, line: lineNo }, commit });
      }
    }
    lineNo++;
  }

  const findings: Finding[] = [];
  const values = new Set<string>();
  for (const [value, { match, commit: c }] of byValue) {
    values.add(value);
    findings.push(secretFinding(match, `commit:${c}`, c));
  }
  for (const { match, commit: c } of fileHits.values()) findings.push(secretFinding(match, `commit:${c}`, c));
  return { findings, values, commitsScanned: commits };
}

/** Lance `git log -p` sur la plage demandée et analyse sa sortie. */
export async function scanHistory(root: string, rules: Rule[], opts: HistoryScanOptions): Promise<HistoryScanResult> {
  const child = spawn('git', gitLogArgs(opts.range), { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
  const exit = new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const result = await scanLogStream(rl, rules, opts);
  const code = await exit;
  if (code !== 0) throw new Error(`git log a échoué (${code}) : ${stderr.trim()}`);
  return result;
}
