/**
 * Moteur d'exécution des règles : applique le détecteur d'une règle à un fichier
 * et renvoie des correspondances brutes.
 *
 * Une correspondance brute (`RawMatch`) peut contenir la valeur détectée
 * (`value`) : elle sert UNIQUEMENT en mémoire (masquage des journaux,
 * dédoublonnage) et n'est jamais recopiée dans un `Finding`.
 */
import picomatch from 'picomatch';
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node, type YAMLMap } from 'yaml';
import type { Rule } from './schema.js';

export interface FileInput {
  /** Chemin relatif, séparateur `/`. */
  path: string;
  content: string;
}

export interface RawMatch {
  rule: Rule;
  file: string;
  line?: number;
  /** Valeur capturée — usage interne uniquement, jamais exportée. */
  value?: string;
  /** Texte de la ligne — usage interne (empreinte des règles non sensibles). */
  lineText?: string;
  /** Contexte non sensible propre au détecteur (ex. `uses:` d'une étape). */
  context?: string;
}

/** Au-delà, une ligne est considérée comme minifiée et ignorée (évite les regex coûteuses). */
export const MAX_LINE_LENGTH = 4000;

const regexCache = new Map<string, RegExp>();
function compile(pattern: string, flags: string): RegExp {
  const key = `${flags}/${pattern}`;
  let re = regexCache.get(key);
  if (!re) {
    re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
    regexCache.set(key, re);
  }
  return re;
}

/** La règle s'applique-t-elle à ce chemin (motifs `files` / `excludeFiles`) ? */
export function ruleAppliesTo(rule: Rule, file: string): boolean {
  const opts = { dot: true };
  if (!picomatch(rule.files, opts)(file)) return false;
  return !(rule.excludeFiles.length > 0 && picomatch(rule.excludeFiles, opts)(file));
}

/** Applique le détecteur d'une règle à un fichier, sans vérifier `files`. */
export function runDetector(rule: Rule, input: FileInput): RawMatch[] {
  const d = rule.detector;
  switch (d.type) {
    case 'regex':
      return regexDetect(rule, d.pattern, d.flags, d.allow, d.allowLine, input);
    case 'filename': {
      const opts = { dot: true };
      const forbidden = picomatch(d.patterns, opts)(input.path);
      const allowed = d.allow.length > 0 && picomatch(d.allow, opts)(input.path);
      return forbidden && !allowed ? [{ rule, file: input.path, context: 'filename' }] : [];
    }
    case 'workflow-permissions':
      return workflowPermissions(rule, d.mode, input);
    case 'action-pinning':
      return actionPinning(rule, input);
  }
}

/** Applique toutes les règles concernées à un fichier. */
export function scanFile(rules: Rule[], input: FileInput): RawMatch[] {
  return rules.filter((r) => ruleAppliesTo(r, input.path)).flatMap((r) => runDetector(r, input));
}

function regexDetect(
  rule: Rule,
  pattern: string,
  flags: string,
  allow: string[],
  allowLine: string[],
  input: FileInput,
): RawMatch[] {
  const re = compile(pattern, flags);
  const lineAllow = allowLine.map((p) => compile(p, flags));
  const out: RawMatch[] = [];
  const lines = input.content.split(/\r?\n/);
  lines.forEach((text, idx) => {
    if (text.length > MAX_LINE_LENGTH) return;
    if (lineAllow.some((a) => { a.lastIndex = 0; return a.test(text); })) return;
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      // Le groupe nommé « secret » (s'il existe) est la valeur à masquer ; sinon toute la capture.
      const value = m.groups?.secret ?? m[0];
      if (allow.some((a) => m[0].includes(a))) continue;
      out.push({ rule, file: input.path, line: idx + 1, value, lineText: text });
    }
  });
  return out;
}

/** Ligne (1-indexée) d'un nœud YAML. */
function lineOf(node: Node | null | undefined, counter: LineCounter): number | undefined {
  const start = node?.range?.[0];
  return start === undefined ? undefined : counter.linePos(start).line;
}

function parseWorkflow(input: FileInput): { doc: YAMLMap; counter: LineCounter } | undefined {
  const counter = new LineCounter();
  const doc = parseDocument(input.content, { lineCounter: counter });
  if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined;
  return { doc: doc.contents, counter };
}

function workflowPermissions(rule: Rule, mode: 'write-all' | 'missing', input: FileInput): RawMatch[] {
  const parsed = parseWorkflow(input);
  if (!parsed) return [];
  const { doc, counter } = parsed;
  const out: RawMatch[] = [];
  const topPerms = doc.get('permissions', true) as Node | undefined;
  const jobs = doc.get('jobs', true);

  if (mode === 'write-all') {
    if (isScalar(topPerms) && topPerms.value === 'write-all') {
      out.push({ rule, file: input.path, line: lineOf(topPerms, counter), context: 'workflow' });
    }
    if (isMap(jobs)) {
      for (const pair of jobs.items) {
        const job = pair.value;
        if (!isMap(job)) continue;
        const perms = job.get('permissions', true) as Node | undefined;
        if (isScalar(perms) && perms.value === 'write-all') {
          out.push({ rule, file: input.path, line: lineOf(perms, counter), context: `job:${String((pair.key as { value?: unknown })?.value)}` });
        }
      }
    }
    return out;
  }

  // mode « missing » : aucune permission au niveau du workflow et au moins un job sans permissions.
  if (topPerms !== undefined || !isMap(jobs)) return out;
  for (const pair of jobs.items) {
    const job = pair.value;
    if (isMap(job) && !job.has('permissions')) {
      out.push({ rule, file: input.path, line: lineOf(pair.key as Node, counter), context: 'missing' });
      break; // un seul signalement par fichier
    }
  }
  return out;
}

/** Une référence `uses:` est-elle épinglée de façon immuable ? */
export function isPinned(uses: string): boolean {
  if (uses.startsWith('./') || uses.startsWith('.\\')) return true; // action locale
  if (uses.startsWith('docker://')) return /@sha256:[0-9a-f]{64}$/.test(uses);
  const at = uses.lastIndexOf('@');
  if (at < 0) return false;
  return /^[0-9a-f]{40}$/.test(uses.slice(at + 1));
}

function actionPinning(rule: Rule, input: FileInput): RawMatch[] {
  const parsed = parseWorkflow(input);
  if (!parsed) return [];
  const { doc, counter } = parsed;
  const jobs = doc.get('jobs', true);
  if (!isMap(jobs)) return [];
  const out: RawMatch[] = [];
  const check = (node: unknown) => {
    if (isScalar(node) && typeof node.value === 'string' && !isPinned(node.value)) {
      out.push({ rule, file: input.path, line: lineOf(node, counter), context: node.value });
    }
  };
  for (const pair of jobs.items) {
    const job = pair.value;
    if (!isMap(job)) continue;
    check(job.get('uses', true)); // workflow réutilisable
    const steps = job.get('steps', true);
    if (isSeq(steps)) {
      for (const step of steps.items) if (isMap(step)) check(step.get('uses', true));
    }
  }
  return out;
}
