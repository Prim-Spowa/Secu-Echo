/**
 * Création des issues GitHub (US-19).
 *  - une issue par problème nouveau, dédoublonnée grâce à l'empreinte cachée dans le corps ;
 *  - problème sensible : AUCUN détail (ni fichier, ni ligne, ni type), seulement un renvoi
 *    vers le rapport, plus la procédure de révocation s'il s'agit d'un secret.
 */
import { SEVERITY_LABELS, sortFindings, type Finding } from '../findings.js';

export const ISSUE_LABEL = 'secu-echo';
const MARK = /<!-- secu-echo:fingerprint=([0-9a-f]+) -->/;

/** Nombre maximal d'issues créées par exécution (évite d'inonder un dépôt au premier passage). */
export const MAX_NEW_ISSUES = 20;

/** Accès minimal à l'API GitHub, injectable pour les tests. */
export interface IssuesApi {
  ensureLabel(name: string): Promise<void>;
  /** Corps des issues ouvertes portant le label. */
  listOpenIssueBodies(label: string): Promise<string[]>;
  createIssue(title: string, body: string, labels: string[]): Promise<number>;
}

export function fingerprintComment(fp: string): string {
  return `<!-- secu-echo:fingerprint=${fp} -->`;
}

export function extractFingerprint(body: string | null | undefined): string | undefined {
  return body ? MARK.exec(body)?.[1] : undefined;
}

const SECRET_PROCEDURE = `### Que faire ?
1. **Révoquez** le secret auprès du service concerné : il doit être considéré comme compromis, même s'il a été supprimé du code.
2. **Générez** un nouveau secret et stockez-le dans un secret GitHub ou un coffre-fort, jamais dans le code.
3. **Nettoyez l'historique** git si nécessaire (git filter-repo ou BFG), puis prévenez les personnes qui ont cloné le dépôt.`;

/** Titre et corps de l'issue d'un problème. */
export function issueContent(f: Finding, runUrl: string): { title: string; body: string } {
  const footer = `\n\n---\n<sub>Issue ouverte automatiquement par Secu-Echo.</sub>\n${fingerprintComment(f.fingerprint)}`;
  if (f.sensitive) {
    const body = [
      `Secu-Echo a détecté un **problème sensible** de gravité **${SEVERITY_LABELS[f.severity].toLowerCase()}**.`,
      '',
      "Par sécurité, ce dépôt pouvant être public, aucun détail n'est donné ici.",
      `👉 Consultez le rapport de l'exécution : ${runUrl}`,
      ...(f.family === 'secret' ? ['', SECRET_PROCEDURE] : []),
    ].join('\n');
    return { title: `Secu-Echo : problème ${f.severity === 'critique' ? 'critique' : 'sensible'} détecté`, body: body + footer };
  }
  const location = f.line ? `${f.file}:${f.line}` : f.file;
  const body = [
    `**Gravité :** ${SEVERITY_LABELS[f.severity]}`,
    `**Règle :** \`${f.ruleId}\``,
    `**Emplacement :** \`${location}\``,
    ...(f.detail ? [`**Détail :** ${f.detail}`] : []),
    '',
    `### Recommandation`,
    f.recommendation,
    '',
    `Rapport complet : ${runUrl}`,
  ].join('\n');
  return { title: `Secu-Echo : ${f.title}`, body: body + footer };
}

export interface IssueSyncResult {
  created: number[];
  alreadyOpen: number;
  /** Problèmes non ouverts car la limite par exécution est atteinte. */
  deferred: number;
}

export async function syncIssues(api: IssuesApi, findings: Finding[], runUrl: string): Promise<IssueSyncResult> {
  const result: IssueSyncResult = { created: [], alreadyOpen: 0, deferred: 0 };
  if (findings.length === 0) return result;
  await api.ensureLabel(ISSUE_LABEL);
  const existing = new Set((await api.listOpenIssueBodies(ISSUE_LABEL)).map(extractFingerprint).filter(Boolean));
  for (const f of sortFindings(findings)) {
    if (existing.has(f.fingerprint)) {
      result.alreadyOpen++;
      continue;
    }
    if (result.created.length >= MAX_NEW_ISSUES) {
      result.deferred++;
      continue;
    }
    const { title, body } = issueContent(f, runUrl);
    result.created.push(await api.createIssue(title, body, [ISSUE_LABEL]));
    existing.add(f.fingerprint);
  }
  return result;
}

/** Octokit minimal utilisé par l'adaptateur (sous-ensemble de @actions/github). */
export interface OctokitLike {
  rest: {
    issues: {
      getLabel(p: { owner: string; repo: string; name: string }): Promise<unknown>;
      createLabel(p: { owner: string; repo: string; name: string; color: string; description: string }): Promise<unknown>;
      listForRepo(p: { owner: string; repo: string; labels: string; state: 'open'; per_page: number; page: number }): Promise<{ data: Array<{ body?: string | null; pull_request?: unknown }> }>;
      create(p: { owner: string; repo: string; title: string; body: string; labels: string[] }): Promise<{ data: { number: number } }>;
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
    async listOpenIssueBodies(label) {
      const bodies: string[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data } = await octokit.rest.issues.listForRepo({ owner, repo, labels: label, state: 'open', per_page: 100, page });
        bodies.push(...data.filter((i) => !i.pull_request).map((i) => i.body ?? ''));
        if (data.length < 100) break;
      }
      return bodies;
    },
    async createIssue(title, body, labels) {
      const { data } = await octokit.rest.issues.create({ owner, repo, title, body, labels });
      return data.number;
    },
  };
}
