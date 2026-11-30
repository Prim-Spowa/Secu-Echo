/**
 * Adaptateur Octokit → SetupApi (appels réels à l'API GitHub).
 */
import type { RepoInfo, SetupApi } from './setup.js';
import { ACTION_REPO } from './setup.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- typage minimal de l'Octokit de @actions/github */
type Octokit = { rest: any; paginate: (fn: any, params: any) => Promise<any[]> };

const isNotFound = (e: unknown) => (e as { status?: number }).status === 404;

export function octokitSetupApi(octokit: Octokit): SetupApi {
  return {
    async listRepos(owner) {
      const raw = owner
        ? await octokit.paginate(octokit.rest.repos.listForUser, { username: owner, type: 'owner', per_page: 100 })
        : await octokit.paginate(octokit.rest.repos.listForAuthenticatedUser, { affiliation: 'owner', per_page: 100 });
      return raw.map(
        (r: any): RepoInfo => ({ name: r.name, owner: r.owner.login, archived: !!r.archived, fork: !!r.fork, defaultBranch: r.default_branch }),
      );
    },
    async resolveActionSha(ref) {
      const { data } = await octokit.rest.repos.getCommit({ ...ACTION_REPO, ref });
      return data.sha as string;
    },
    async fileExists(repo, path) {
      try {
        await octokit.rest.repos.getContent({ owner: repo.owner, repo: repo.name, path, ref: repo.defaultBranch });
        return true;
      } catch (e) {
        if (isNotFound(e)) return false;
        throw e;
      }
    },
    async openPullRequestExists(repo, branch) {
      const { data } = await octokit.rest.pulls.list({ owner: repo.owner, repo: repo.name, state: 'open', head: `${repo.owner}:${branch}` });
      return data.length > 0;
    },
    async createSetupPullRequest(repo, branch, path, content) {
      const base = { owner: repo.owner, repo: repo.name };
      const { data: ref } = await octokit.rest.git.getRef({ ...base, ref: `heads/${repo.defaultBranch}` });
      try {
        await octokit.rest.git.createRef({ ...base, ref: `refs/heads/${branch}`, sha: ref.object.sha });
      } catch (e) {
        // Branche restée d'une tentative précédente : on la repositionne sur la branche par défaut.
        if ((e as { status?: number }).status !== 422) throw e;
        await octokit.rest.git.updateRef({ ...base, ref: `heads/${branch}`, sha: ref.object.sha, force: true });
      }
      await octokit.rest.repos.createOrUpdateFileContents({
        ...base,
        path,
        branch,
        message: 'ci: ajoute le contrôle de sécurité Secu-Echo',
        content: Buffer.from(content, 'utf8').toString('base64'),
      });
      const { data: pr } = await octokit.rest.pulls.create({
        ...base,
        head: branch,
        base: repo.defaultBranch,
        title: 'Ajout du contrôle de sécurité Secu-Echo',
        body: [
          'Cette PR ajoute le workflow **Secu-Echo**, qui contrôle la sécurité du dépôt à chaque push et pull request :',
          'secrets (y compris dans l’historique), dépendances vulnérables, code dangereux et workflows risqués.',
          '',
          '- Le check échoue en cas de problème **critique**.',
          '- Les issues ne sont ouvertes que sur la branche par défaut, sans aucun détail pour les problèmes sensibles.',
          '- Faux positifs : ajoutez un fichier `.secu-echo.yml` (voir le README de Secu-Echo).',
          '',
          `https://github.com/${ACTION_REPO.owner}/${ACTION_REPO.repo}`,
        ].join('\n'),
      });
      return pr.html_url as string;
    },
  };
}
