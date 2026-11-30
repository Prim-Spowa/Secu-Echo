/**
 * Outil d'installation (US-03) : ouvre dans chaque dépôt du compte une PR qui
 * ajoute le workflow Secu-Echo. Le propriétaire reste maître de la fusion.
 *
 * Dépôts ignorés : archivés, forks, déjà équipés, PR d'installation déjà ouverte.
 */

export const WORKFLOW_PATH = '.github/workflows/secu-echo.yml';
export const SETUP_BRANCH = 'secu-echo/setup';
export const ACTION_REPO = { owner: 'Prim-Spowa', repo: 'Secu-Echo' };

/** actions/checkout épinglé par SHA (v7.0.1). */
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';

/** Contenu du workflow installé, avec Secu-Echo épinglé par SHA. */
export function workflowContent(actionSha: string, actionRef: string): string {
  return `# Contrôle de sécurité Secu-Echo — https://github.com/${ACTION_REPO.owner}/${ACTION_REPO.repo}
name: Secu-Echo

on:
  push:
  pull_request:

permissions:
  contents: read
  issues: write

jobs:
  secu-echo:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
        with:
          fetch-depth: 0 # nécessaire pour analyser l'historique git
      - uses: ${ACTION_REPO.owner}/${ACTION_REPO.repo}@${actionSha} # ${actionRef}
        with:
          # Optionnel : jeton personnel (droits repo + workflow) pour le contrôle complet
          # des réglages et les PR de correction. Créez le secret SECU_ECHO_TOKEN pour l'activer.
          admin-token: \${{ secrets.SECU_ECHO_TOKEN }}
`;
}

export interface RepoInfo {
  name: string;
  owner: string;
  archived: boolean;
  fork: boolean;
  defaultBranch: string;
}

/** Accès minimal à l'API GitHub, injectable pour les tests. */
export interface SetupApi {
  listRepos(owner?: string): Promise<RepoInfo[]>;
  /** SHA du commit de Secu-Echo correspondant à une référence (branche ou tag). */
  resolveActionSha(ref: string): Promise<string>;
  fileExists(repo: RepoInfo, path: string): Promise<boolean>;
  openPullRequestExists(repo: RepoInfo, branch: string): Promise<boolean>;
  /** Crée la branche, le fichier et la PR ; renvoie l'URL de la PR. */
  createSetupPullRequest(repo: RepoInfo, branch: string, path: string, content: string): Promise<string>;
}

export interface SetupOptions {
  owner?: string;
  /** Un seul dépôt (nom sans propriétaire). */
  repo?: string;
  dryRun?: boolean;
  /** Version de Secu-Echo à installer (branche ou tag). */
  actionRef?: string;
}

export type SetupStatus = 'pr-ouverte' | 'a-equiper' | 'archive' | 'fork' | 'deja-equipe' | 'pr-deja-ouverte' | 'erreur';

export interface SetupEntry {
  repo: string;
  status: SetupStatus;
  detail?: string;
}

const LABELS: Record<SetupStatus, string> = {
  'pr-ouverte': 'PR ouverte',
  'a-equiper': 'à équiper (simulation)',
  archive: 'ignoré : archivé',
  fork: 'ignoré : fork',
  'deja-equipe': 'ignoré : déjà équipé',
  'pr-deja-ouverte': "ignoré : PR d'installation déjà ouverte",
  erreur: 'erreur',
};

export async function setup(api: SetupApi, opts: SetupOptions = {}): Promise<SetupEntry[]> {
  const actionRef = opts.actionRef ?? 'main';
  const actionSha = await api.resolveActionSha(actionRef);
  const content = workflowContent(actionSha, actionRef);
  let repos = await api.listRepos(opts.owner);
  if (opts.repo) repos = repos.filter((r) => r.name.toLowerCase() === opts.repo!.toLowerCase());

  const entries: SetupEntry[] = [];
  for (const repo of repos) {
    const name = `${repo.owner}/${repo.name}`;
    // Secu-Echo lui-même a déjà sa propre CI d'auto-analyse.
    if (repo.owner.toLowerCase() === ACTION_REPO.owner.toLowerCase() && repo.name.toLowerCase() === ACTION_REPO.repo.toLowerCase()) {
      entries.push({ repo: name, status: 'deja-equipe' });
      continue;
    }
    if (repo.archived) {
      entries.push({ repo: name, status: 'archive' });
      continue;
    }
    if (repo.fork) {
      entries.push({ repo: name, status: 'fork' });
      continue;
    }
    try {
      if (await api.fileExists(repo, WORKFLOW_PATH)) {
        entries.push({ repo: name, status: 'deja-equipe' });
      } else if (await api.openPullRequestExists(repo, SETUP_BRANCH)) {
        entries.push({ repo: name, status: 'pr-deja-ouverte' });
      } else if (opts.dryRun) {
        entries.push({ repo: name, status: 'a-equiper' });
      } else {
        const url = await api.createSetupPullRequest(repo, SETUP_BRANCH, WORKFLOW_PATH, content);
        entries.push({ repo: name, status: 'pr-ouverte', detail: url });
      }
    } catch (e) {
      entries.push({ repo: name, status: 'erreur', detail: (e as Error).message });
    }
  }
  return entries;
}

/** Récapitulatif lisible : traités puis ignorés, avec la raison. */
export function formatSummary(entries: SetupEntry[]): string {
  if (entries.length === 0) return 'Aucun dépôt trouvé.';
  const width = Math.max(...entries.map((e) => e.repo.length));
  const lines = entries.map((e) => `  ${e.repo.padEnd(width)}  ${LABELS[e.status]}${e.detail ? ` — ${e.detail}` : ''}`);
  const count = (s: SetupStatus) => entries.filter((e) => e.status === s).length;
  lines.push('');
  lines.push(
    `${count('pr-ouverte')} PR ouverte(s), ${count('a-equiper')} à équiper, ${entries.length - count('pr-ouverte') - count('a-equiper') - count('erreur')} ignoré(s), ${count('erreur')} erreur(s).`,
  );
  return lines.join('\n');
}
