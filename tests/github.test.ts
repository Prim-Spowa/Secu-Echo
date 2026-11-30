/** Issues (US-19) et outil d'installation (US-03), avec API GitHub simulée. */
import { describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../src/cli.js';
import { formatSummary, setup, workflowContent, type RepoInfo, type SetupApi } from '../src/cli/setup.js';
import type { Finding } from '../src/findings.js';
import {
  extractFingerprint,
  issueContent,
  MAX_NEW_ISSUES,
  octokitIssuesApi,
  syncIssues,
  type IssuesApi,
  type OctokitLike,
} from '../src/github/issues.js';
import { shouldCreateIssues } from '../src/main.js';
import { FAKE } from './helpers.js';

const finding = (over: Partial<Finding> = {}): Finding => ({
  ruleId: 'SE-WF-ACTION-NOT-PINNED',
  family: 'workflow',
  severity: 'moyen',
  title: 'Action tierce non épinglée par SHA',
  file: '.github/workflows/ci.yml',
  line: 8,
  sensitive: false,
  recommendation: 'Épinglez par SHA.',
  detail: 'actions/checkout@v4',
  fingerprint: 'aaaa1111',
  ...over,
});
const secret = finding({
  ruleId: 'SE-SECRET-AWS-ACCESS-KEY',
  family: 'secret',
  severity: 'critique',
  title: "Clé d'accès AWS exposée",
  file: 'src/config/aws-prod.ts',
  line: 12,
  sensitive: true,
  detail: undefined,
  fingerprint: 'bbbb2222',
});
const RUN = 'https://github.com/o/r/actions/runs/42';

function fakeApi(existingBodies: string[] = []): IssuesApi & { created: Array<{ title: string; body: string }> } {
  const created: Array<{ title: string; body: string }> = [];
  return {
    created,
    ensureLabel: vi.fn(async () => {}),
    listOpenIssueBodies: vi.fn(async () => existingBodies),
    createIssue: vi.fn(async (title: string, body: string) => {
      created.push({ title, body });
      return created.length;
    }),
  };
}

describe('contenu des issues', () => {
  it('détaille un problème non sensible', () => {
    const { title, body } = issueContent(finding(), RUN);
    expect(title).toBe('Secu-Echo : Action tierce non épinglée par SHA');
    expect(body).toContain('`.github/workflows/ci.yml:8`');
    expect(body).toContain('actions/checkout@v4');
    expect(extractFingerprint(body)).toBe('aaaa1111');
  });

  it("ne donne AUCUN détail pour un problème sensible, mais la procédure pour un secret", () => {
    const { title, body } = issueContent(secret, RUN);
    expect(title).toBe('Secu-Echo : problème critique détecté');
    for (const leak of ['aws', 'AWS', 'aws-prod', ':12', 'SE-SECRET', FAKE.aws]) {
      expect(`${title}\n${body}`).not.toContain(leak);
    }
    expect(body).toContain(RUN);
    expect(body).toContain('Révoquez');
    const sast = issueContent(finding({ family: 'sast', severity: 'eleve', sensitive: true }), RUN);
    expect(sast.title).toBe('Secu-Echo : problème sensible détecté');
    expect(sast.body).not.toContain('Révoquez');
    expect(extractFingerprint(null)).toBeUndefined();
  });
});

describe('synchronisation des issues', () => {
  it('crée une issue par nouveau problème, sans doublon', async () => {
    const api = fakeApi([issueContent(finding(), RUN).body, 'issue sans empreinte']);
    const res = await syncIssues(api, [finding(), secret, { ...secret }], RUN);
    expect(res).toEqual({ created: [1], alreadyOpen: 2, deferred: 0 });
    expect(api.created[0]?.title).toBe('Secu-Echo : problème critique détecté');
    expect(api.ensureLabel).toHaveBeenCalledWith('secu-echo');
  });

  it('limite le nombre d’issues par exécution et ne fait rien sans problème', async () => {
    const many = Array.from({ length: MAX_NEW_ISSUES + 3 }, (_, i) => finding({ fingerprint: `f${i}` }));
    expect((await syncIssues(fakeApi(), many, RUN)).deferred).toBe(3);
    const api = fakeApi();
    await syncIssues(api, [], RUN);
    expect(api.ensureLabel).not.toHaveBeenCalled();
  });

  it("n'ouvre des issues que sur un push vers la branche par défaut", () => {
    expect(shouldCreateIssues('push', 'refs/heads/main', 'main', true)).toBe(true);
    expect(shouldCreateIssues('pull_request', 'refs/pull/3/merge', 'main', true)).toBe(false);
    expect(shouldCreateIssues('push', 'refs/heads/feature', 'main', true)).toBe(false);
    expect(shouldCreateIssues('push', 'refs/heads/main', 'main', false)).toBe(false);
    expect(shouldCreateIssues('push', 'refs/heads/main', undefined, true)).toBe(false);
  });

  it("l'adaptateur Octokit crée le label manquant, pagine et ignore les PR", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ body: `b${i}` }));
    const octokit: OctokitLike = {
      rest: {
        issues: {
          getLabel: vi.fn(async () => { throw Object.assign(new Error('Not Found'), { status: 404 }); }),
          createLabel: vi.fn(async () => ({})),
          listForRepo: vi.fn(async ({ page }) => ({ data: page === 1 ? page1 : [{ body: null }, { body: 'pr', pull_request: {} }] })),
          create: vi.fn(async () => ({ data: { number: 7 } })),
        },
      },
    };
    const api = octokitIssuesApi(octokit, 'o', 'r');
    await api.ensureLabel('secu-echo');
    expect(octokit.rest.issues.createLabel).toHaveBeenCalled();
    expect(await api.listOpenIssueBodies('secu-echo')).toHaveLength(101);
    expect(await api.createIssue('t', 'b', ['secu-echo'])).toBe(7);
  });
});

describe('outil d’installation', () => {
  const repo = (name: string, over: Partial<RepoInfo> = {}): RepoInfo => ({ name, owner: 'Prim-Spowa', archived: false, fork: false, defaultBranch: 'main', ...over });
  const repos = [
    repo('RepoLaunch'),
    repo('Voxtrait'),
    repo('ancien', { archived: true }),
    repo('fork-de-lib', { fork: true }),
    repo('deja'),
    repo('en-cours'),
    repo('Secu-Echo'),
    repo('casse'),
  ];
  const fakeSetupApi = (): SetupApi => ({
    listRepos: vi.fn(async () => repos),
    resolveActionSha: vi.fn(async () => 'c'.repeat(40)),
    fileExists: vi.fn(async (r: RepoInfo) => r.name === 'deja'),
    openPullRequestExists: vi.fn(async (r: RepoInfo) => {
      if (r.name === 'casse') throw new Error('403 interdit');
      return r.name === 'en-cours';
    }),
    createSetupPullRequest: vi.fn(async (r: RepoInfo) => `https://github.com/Prim-Spowa/${r.name}/pull/1`),
  });

  it('ouvre une PR dans les dépôts à équiper et ignore les autres avec la raison', async () => {
    const api = fakeSetupApi();
    const entries = await setup(api);
    expect(entries.map((e) => [e.repo.split('/')[1], e.status])).toEqual([
      ['RepoLaunch', 'pr-ouverte'],
      ['Voxtrait', 'pr-ouverte'],
      ['ancien', 'archive'],
      ['fork-de-lib', 'fork'],
      ['deja', 'deja-equipe'],
      ['en-cours', 'pr-deja-ouverte'],
      ['Secu-Echo', 'deja-equipe'],
      ['casse', 'erreur'],
    ]);
    expect(api.createSetupPullRequest).toHaveBeenCalledTimes(2);
    const summary = formatSummary(entries);
    expect(summary).toContain('ignoré : archivé');
    expect(summary).toContain('2 PR ouverte(s), 0 à équiper, 5 ignoré(s), 1 erreur(s).');
  });

  it('simule sans rien modifier et cible un seul dépôt', async () => {
    const api = fakeSetupApi();
    const entries = await setup(api, { dryRun: true, repo: 'voxtrait', actionRef: 'v1' });
    expect(entries).toEqual([{ repo: 'Prim-Spowa/Voxtrait', status: 'a-equiper' }]);
    expect(api.createSetupPullRequest).not.toHaveBeenCalled();
    expect(api.resolveActionSha).toHaveBeenCalledWith('v1');
    expect(formatSummary([])).toBe('Aucun dépôt trouvé.');
  });

  it('installe un workflow épinglé par SHA, avec historique complet et permissions minimales', () => {
    const wf = workflowContent('d'.repeat(40), 'main');
    expect(wf).toContain(`Prim-Spowa/Secu-Echo@${'d'.repeat(40)} # main`);
    expect(wf).toContain('fetch-depth: 0');
    expect(wf).toMatch(/permissions:\n {2}contents: read\n {2}issues: write/);
  });

  it('lit les arguments de la ligne de commande', () => {
    expect(parseArgs(['setup', '--dry-run', '--repo', 'x', '--owner', 'o', '--version', 'v1'])).toEqual({
      command: 'setup',
      help: false,
      options: { dryRun: true, repo: 'x', owner: 'o', actionRef: 'v1' },
    });
    expect(parseArgs(['--help']).help).toBe(true);
    expect(() => parseArgs(['setup', '--repo'])).toThrow(/Valeur manquante/);
    expect(() => parseArgs(['setup', '--inconnu'])).toThrow(/Option inconnue/);
  });
});
