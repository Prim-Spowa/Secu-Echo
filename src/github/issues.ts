/**
 * Issues GitHub (US-19, US-20).
 *  - une issue par problème nouveau ; pour les dépendances, une issue par paquet@version
 *    qui regroupe toutes ses failles (TS-14) ;
 *  - dédoublonnage grâce à l'empreinte cachée dans le corps ;
 *  - problème sensible : AUCUN détail (ni fichier, ni ligne, ni type), seulement un renvoi
 *    vers le rapport, plus la procédure de révocation s'il s'agit d'un secret ;
 *  - fermeture automatique des issues dont le problème a disparu (TS-15), avec garde-fous.
 */
import {
  fingerprint,
  SEVERITY_LABELS,
  severityRank,
  sortFindings,
  type Family,
  type Finding,
  type Severity,
} from '../findings.js';

export const ISSUE_LABEL = 'secu-echo';
const MARK = /<!-- secu-echo:fingerprint=([0-9a-f]+)(?: family=([a-z]+))? -->/;

/** Nombre maximal d'issues créées par exécution (évite d'inonder un dépôt au premier passage). */
export const MAX_NEW_ISSUES = 20;

export interface OpenIssue {
  number: number;
  body: string;
}

/** Accès minimal à l'API GitHub, injectable pour les tests. */
export interface IssuesApi {
  ensureLabel(name: string): Promise<void>;
  listOpenIssues(label: string): Promise<OpenIssue[]>;
  createIssue(title: string, body: string, labels: string[]): Promise<number>;
  closeIssue(number: number, comment: string): Promise<void>;
}

/** Unité d'issue : un problème, ou une dépendance regroupant plusieurs failles. */
export interface IssueUnit {
  fingerprint: string;
  family: Family;
  severity: Severity;
  sensitive: boolean;
  findings: Finding[];
}

export function fingerprintComment(fp: string, family?: Family): string {
  return `<!-- secu-echo:fingerprint=${fp}${family ? ` family=${family}` : ''} -->`;
}

export function extractMarker(body: string | null | undefined): { fingerprint: string; family?: Family } | undefined {
  const m = body ? MARK.exec(body) : null;
  return m ? { fingerprint: m[1]!, family: m[2] as Family | undefined } : undefined;
}

/** Compatibilité MVP : empreinte seule. */
export function extractFingerprint(body: string | null | undefined): string | undefined {
  return extractMarker(body)?.fingerprint;
}

/** Regroupe les problèmes en unités d'issue (dépendances par paquet@version). */
export function toIssueUnits(findings: Finding[]): IssueUnit[] {
  const units: IssueUnit[] = [];
  const groups = new Map<string, IssueUnit>();
  for (const f of sortFindings(findings)) {
    if (f.family !== 'dependency' || !f.package) {
      units.push({ fingerprint: f.fingerprint, family: f.family, severity: f.severity, sensitive: f.sensitive, findings: [f] });
      continue;
    }
    const key = `${f.file}\u0000${f.package.name}@${f.package.version}`;
    let unit = groups.get(key);
    if (!unit) {
      unit = {
        fingerprint: fingerprint('SE-DEP-GROUP', f.file, `${f.package.name}@${f.package.version}`),
        family: 'dependency',
        severity: f.severity,
        sensitive: false,
        findings: [],
      };
      groups.set(key, unit);
      units.push(unit);
    }
    unit.findings.push(f);
    if (severityRank(f.severity) < severityRank(unit.severity)) unit.severity = f.severity;
    unit.sensitive ||= f.sensitive;
  }
  return units.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
}

const SECRET_PROCEDURE = `### Que faire ?
1. **Révoquez** le secret auprès du service concerné : il doit être considéré comme compromis, même s'il a été supprimé du code.
2. **Générez** un nouveau secret et stockez-le dans un secret GitHub ou un coffre-fort, jamais dans le code.
3. **Nettoyez l'historique** git si nécessaire (git filter-repo ou BFG), puis prévenez les personnes qui ont cloné le dépôt.
4. **Fermez cette issue** vous-même une fois le secret révoqué : Secu-Echo ne ferme jamais une issue de secret automatiquement.`;

/** Version corrigée la plus haute exigée par l'ensemble des failles d'un paquet. */
function highestFix(findings: Finding[]): string | undefined {
  const fixes = findings.map((f) => f.package?.fixed).filter((v): v is string => !!v);
  return fixes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
}

/** Titre et corps de l'issue d'une unité. */
export function issueContent(unit: IssueUnit, runUrl: string): { title: string; body: string } {
  const footer = `\n\n---\n<sub>Issue ouverte automatiquement par Secu-Echo.</sub>\n${fingerprintComment(unit.fingerprint, unit.family)}`;
  const first = unit.findings[0]!;
  if (unit.sensitive) {
    const body = [
      `Secu-Echo a détecté un **problème sensible** de gravité **${SEVERITY_LABELS[unit.severity].toLowerCase()}**.`,
      '',
      "Par sécurité, ce dépôt pouvant être public, aucun détail n'est donné ici.",
      `👉 Consultez le rapport de l'exécution : ${runUrl}`,
      ...(unit.family === 'secret' ? ['', SECRET_PROCEDURE] : []),
    ].join('\n');
    return { title: `Secu-Echo : problème ${unit.severity === 'critique' ? 'critique' : 'sensible'} détecté`, body: body + footer };
  }
  if (unit.family === 'dependency' && first.package) {
    const pkg = first.package;
    const fix = highestFix(unit.findings);
    const body = [
      `**Gravité maximale :** ${SEVERITY_LABELS[unit.severity]}`,
      `**Dépendance :** \`${pkg.name}@${pkg.version}\` (${pkg.ecosystem}) dans \`${first.file}\``,
      '',
      `### Failles connues (${unit.findings.length})`,
      ...unit.findings.map((f) => `- ${SEVERITY_LABELS[f.severity]} — ${f.detail ?? f.package?.vulnId}`),
      '',
      '### Recommandation',
      fix ? `Mettez à jour \`${pkg.name}\` vers la version **${fix}** ou plus récente (corrige toutes les failles listées).` : first.recommendation,
      '',
      `Rapport complet : ${runUrl}`,
    ].join('\n');
    return { title: `Secu-Echo : dépendance vulnérable ${pkg.name}@${pkg.version}`, body: body + footer };
  }
  const location = first.line ? `${first.file}:${first.line}` : first.file;
  const body = [
    `**Gravité :** ${SEVERITY_LABELS[first.severity]}`,
    `**Règle :** \`${first.ruleId}\``,
    `**Emplacement :** \`${location}\``,
    ...(first.detail ? [`**Détail :** ${first.detail}`] : []),
    '',
    `### Recommandation`,
    first.recommendation,
    '',
    `Rapport complet : ${runUrl}`,
  ].join('\n');
  return { title: `Secu-Echo : ${first.title}`, body: body + footer };
}

export interface IssueSyncOptions {
  /** Problèmes ignorés par la configuration : leurs issues sont fermées avec cette mention. */
  ignored?: Finding[];
  /** Familles dont le contrôle est partiel : aucune fermeture pour elles. */
  partialFamilies?: Set<Family>;
  /** Fermer les issues résolues (défaut : oui). */
  closeResolved?: boolean;
}

export interface IssueSyncResult {
  created: number[];
  alreadyOpen: number;
  /** Problèmes non ouverts car la limite par exécution est atteinte. */
  deferred: number;
  closed: number[];
}

/** Famille d'une issue de la version MVP (marqueur sans famille). */
function legacyFamily(body: string): Family | undefined {
  if (body.includes('SE-DEP-')) return 'dependency';
  if (body.includes('Révoquez') || body.includes('problème critique détecté') || body.includes('problème sensible')) return 'secret';
  return undefined;
}

export async function syncIssues(api: IssuesApi, findings: Finding[], runUrl: string, opts: IssueSyncOptions = {}): Promise<IssueSyncResult> {
  const result: IssueSyncResult = { created: [], alreadyOpen: 0, deferred: 0, closed: [] };
  const units = toIssueUnits(findings);
  const closeResolved = opts.closeResolved ?? true;
  if (units.length === 0 && !closeResolved) return result;

  const open = await api.listOpenIssues(ISSUE_LABEL);
  if (units.length === 0 && open.length === 0) return result;
  const existing = new Map<string, OpenIssue>();
  for (const issue of open) {
    const m = extractMarker(issue.body);
    if (m) existing.set(m.fingerprint, issue);
  }

  if (units.length > 0) await api.ensureLabel(ISSUE_LABEL);
  for (const unit of units) {
    if (existing.has(unit.fingerprint)) {
      result.alreadyOpen++;
      continue;
    }
    if (result.created.length >= MAX_NEW_ISSUES) {
      result.deferred++;
      continue;
    }
    const { title, body } = issueContent(unit, runUrl);
    result.created.push(await api.createIssue(title, body, [ISSUE_LABEL]));
    existing.set(unit.fingerprint, { number: -1, body });
  }

  if (!closeResolved) return result;
  const current = new Set(units.map((u) => u.fingerprint));
  const ignored = new Set(toIssueUnits(opts.ignored ?? []).map((u) => u.fingerprint));
  for (const issue of open) {
    const m = extractMarker(issue.body);
    if (!m || current.has(m.fingerprint)) continue;
    const family = m.family ?? legacyFamily(issue.body);
    // Garde-fous : un secret reste compromis tant qu'il n'est pas révoqué ; un contrôle partiel ne prouve rien.
    if (family === 'secret' || (family && opts.partialFamilies?.has(family))) continue;
    const comment = ignored.has(m.fingerprint)
      ? `Ce problème est désormais **ignoré** par la configuration \`.secu-echo.yml\` (justification visible dans le rapport) : ${runUrl}`
      : `✅ Ce problème n'est plus détecté par Secu-Echo : ${runUrl}`;
    await api.closeIssue(issue.number, comment);
    result.closed.push(issue.number);
  }
  return result;
}

/** Octokit minimal utilisé par l'adaptateur (sous-ensemble de @actions/github). */
export interface OctokitLike {
  rest: {
    issues: {
      getLabel(p: { owner: string; repo: string; name: string }): Promise<unknown>;
      createLabel(p: { owner: string; repo: string; name: string; color: string; description: string }): Promise<unknown>;
      listForRepo(p: { owner: string; repo: string; labels: string; state: 'open'; per_page: number; page: number }): Promise<{
        data: Array<{ number: number; body?: string | null; pull_request?: unknown }>;
      }>;
      create(p: { owner: string; repo: string; title: string; body: string; labels: string[] }): Promise<{ data: { number: number } }>;
      createComment(p: { owner: string; repo: string; issue_number: number; body: string }): Promise<unknown>;
      update(p: { owner: string; repo: string; issue_number: number; state: 'closed'; state_reason: 'completed' | 'not_planned' }): Promise<unknown>;
    };
  };
}

/** Adaptateur Octokit → IssuesApi. */
export function octokitIssuesApi(octokit: OctokitLike, owner: string, repo: string): IssuesApi {
  return {
    async ensureLabel(name) {
      try {
        await octokit.rest.issues.getLabel({ owner, repo, name });
      } catch {
        await octokit.rest.issues.createLabel({ owner, repo, name, color: 'b60205', description: 'Problème détecté par Secu-Echo' });
      }
    },
    async listOpenIssues(label) {
      const issues: OpenIssue[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data } = await octokit.rest.issues.listForRepo({ owner, repo, labels: label, state: 'open', per_page: 100, page });
        issues.push(...data.filter((i) => !i.pull_request).map((i) => ({ number: i.number, body: i.body ?? '' })));
        if (data.length < 100) break;
      }
      return issues;
    },
    async createIssue(title, body, labels) {
      const { data } = await octokit.rest.issues.create({ owner, repo, title, body, labels });
      return data.number;
    },
    async closeIssue(number, comment) {
      await octokit.rest.issues.createComment({ owner, repo, issue_number: number, body: comment });
      await octokit.rest.issues.update({ owner, repo, issue_number: number, state: 'closed', state_reason: 'completed' });
    },
  };
}
