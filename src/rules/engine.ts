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
    case 'workflow-pr-target':
      return prTarget(rule, input);
    case 'workflow-expression-injection':
      return expressionInjection(rule, input);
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

/** Le workflow est-il déclenché par `pull_request_target` ? */
function hasPrTarget(doc: YAMLMap): boolean {
  const on: unknown = doc.get('on', true);
  if (isScalar(on)) return on.value === 'pull_request_target';
  if (isSeq(on)) return on.items.some((i) => isScalar(i) && i.value === 'pull_request_target');
  if (isMap(on)) return on.has('pull_request_target');
  return false;
}

/** Steps de tous les jobs. */
function allSteps(doc: YAMLMap): YAMLMap[] {
  const jobs = doc.get('jobs', true);
  if (!isMap(jobs)) return [];
  const out: YAMLMap[] = [];
  for (const pair of jobs.items) {
    const steps = isMap(pair.value) ? pair.value.get('steps', true) : undefined;
    if (isSeq(steps)) for (const st of steps.items) if (isMap(st)) out.push(st);
  }
  return out;
}

const UNTRUSTED_HEAD = /github\.event\.pull_request\.head\.|github\.head_ref|refs\/pull\//;

function prTarget(rule: Rule, input: FileInput): RawMatch[] {
  const parsed = parseWorkflow(input);
  if (!parsed || !hasPrTarget(parsed.doc)) return [];
  const out: RawMatch[] = [];
  for (const step of allSteps(parsed.doc)) {
    const uses = step.get('uses');
    const withMap = step.get('with', true);
    const ref = isMap(withMap) ? (withMap.get('ref', true) as Node | undefined) : undefined;
    if (typeof uses === 'string' && uses.startsWith('actions/checkout') && isScalar(ref) && UNTRUSTED_HEAD.test(String(ref.value))) {
      out.push({ rule, file: input.path, line: lineOf(ref, parsed.counter), context: `checkout:${String(ref.value)}` });
    }
    const run = step.get('run');
    if (typeof run === 'string' && /\b(?:gh\s+pr\s+checkout|git\s+(?:checkout|fetch|switch))\b/.test(run) && UNTRUSTED_HEAD.test(run)) {
      out.push({ rule, file: input.path, line: lineOf(step.get('run', true) as Node, parsed.counter), context: 'run-checkout' });
    }
  }
  return out;
}

/** Contextes contrôlés par un tiers (titre d'issue, corps de PR, nom de branche…). */
export const UNTRUSTED_EXPRESSION = new RegExp(
  String.raw`\$\{\{\s*(?:github\.event\.(?:issue\.(?:title|body)|pull_request\.(?:title|body|head\.ref|head\.label|head\.repo\.default_branch)|comment\.body|review\.body|review_comment\.body|discussion\.(?:title|body)|pages\.[^}]*\.page_name|commits\.[^}]*\.(?:message|author\.(?:email|name))|head_commit\.(?:message|author\.(?:email|name))|workflow_run\.(?:head_branch|head_commit\.message|display_title))|github\.head_ref)\s*\}\}`,
  'g',
);

function expressionInjection(rule: Rule, input: FileInput): RawMatch[] {
  const parsed = parseWorkflow(input);
  if (!parsed) return [];
  const out: RawMatch[] = [];
  const scan = (node: unknown) => {
    if (!isScalar(node) || typeof node.value !== 'string' || !node.range) return;
    const [start, end] = node.range;
    const raw = input.content.slice(start, end);
    for (const m of raw.matchAll(UNTRUSTED_EXPRESSION)) {
      out.push({ rule, file: input.path, line: parsed.counter.linePos(start + (m.index ?? 0)).line, context: m[0].replace(/\s+/g, '') });
    }
  };
  for (const step of allSteps(parsed.doc)) {
    scan(step.get('run', true));
    const uses = step.get('uses');
    const withMap = step.get('with', true);
    if (typeof uses === 'string' && uses.startsWith('actions/github-script') && isMap(withMap)) scan(withMap.get('script', true));
  }
  return out;
}
