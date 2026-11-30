/** Issues (US-19) et outil d'installation (US-03), avec API GitHub simulée. */
import { describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../src/cli.js';
import { formatSummary, setup, workflowContent, type RepoInfo, type SetupApi } from '../src/cli/setup.js';
import type { Finding } from '../src/findings.js';
import {
  extractFingerprint,
  extractMarker,
  issueContent,
  MAX_NEW_ISSUES,
  octokitIssuesApi,
  syncIssues,
  toIssueUnits,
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
const unit = (f: Finding) => toIssueUnits([f])[0]!;
const dep = (vulnId: string, severity: Finding['severity'], fixed?: string, over: Partial<Finding> = {}): Finding =>
  finding({
    ruleId: 'SE-DEP-NPM-VULNERABLE',
    family: 'dependency',
    severity,
    title: 'Dépendance vulnérable next@14.2.35',
    file: 'package-lock.json',
    line: undefined,
    sensitive: severity === 'critique' || severity === 'eleve',
    detail: `${vulnId} — faille`,
    fingerprint: `fp-${vulnId}`,
    package: { ecosystem: 'npm', name: 'next', version: '14.2.35', vulnId, fixed },
    ...over,
  });

function fakeApi(open: Array<{ number: number; body: string }> = []) {
  const created: Array<{ title: string; body: string }> = [];
  const closed: Array<{ number: number; comment: string }> = [];
  const api: IssuesApi = {
    ensureLabel: vi.fn(async () => {}),
    listOpenIssues: vi.fn(async () => open),
    createIssue: vi.fn(async (title: string, body: string) => {
      created.push({ title, body });
      return 100 + created.length;
    }),
    closeIssue: vi.fn(async (number: number, comment: string) => void closed.push({ number, comment })),
  };
  return { api, created, closed };
}

describe('contenu des issues', () => {
  it('détaille un problème non sensible', () => {
    const { title, body } = issueContent(unit(finding()), RUN);
    expect(title).toBe('Secu-Echo : Action tierce non épinglée par SHA');
    expect(body).toContain('`.github/workflows/ci.yml:8`');
    expect(body).toContain('actions/checkout@v4');
    expect(extractMarker(body)).toEqual({ fingerprint: 'aaaa1111', family: 'workflow' });
  });

  it("ne donne AUCUN détail pour un problème sensible, mais la procédure pour un secret", () => {
    const { title, body } = issueContent(unit(secret), RUN);
    expect(title).toBe('Secu-Echo : problème critique détecté');
    for (const leak of ['aws', 'AWS', 'aws-prod', ':12', 'SE-SECRET', FAKE.aws]) {
      expect(`${title}\n${body}`).not.toContain(leak);
    }
    expect(body).toContain(RUN);
    expect(body).toContain('Révoquez');
    const sast = issueContent(unit(finding({ family: 'sast', severity: 'eleve', sensitive: true })), RUN);
    expect(sast.title).toBe('Secu-Echo : problème sensible détecté');
    expect(sast.body).not.toContain('Révoquez');
    expect(extractFingerprint(null)).toBeUndefined();
    expect(extractFingerprint('<!-- secu-echo:fingerprint=abc123 -->')).toBe('abc123');
  });

  it('regroupe les failles d’une même dépendance en une issue (TS-14)', () => {
    const units = toIssueUnits([dep('GHSA-a', 'moyen', '15.5.10'), dep('GHSA-b', 'faible', '15.5.28'), finding(), dep('GHSA-c', 'moyen', undefined, { package: { ecosystem: 'npm', name: 'vite', version: '5.4.21', vulnId: 'GHSA-c' }, fingerprint: 'v' })]);
    expect(units).toHaveLength(3);
    const next = units.find((u) => u.findings[0]?.package?.name === 'next')!;
    expect(next.findings).toHaveLength(2);
    expect(next.severity).toBe('moyen');
    const { title, body } = issueContent(next, RUN);
    expect(title).toBe('Secu-Echo : dépendance vulnérable next@14.2.35');
    expect(body).toContain('Failles connues (2)');
    expect(body).toContain('version **15.5.28**');
    // Une faille grave rend tout le groupe sensible
    const grave = toIssueUnits([dep('GHSA-a', 'moyen'), dep('GHSA-x', 'critique')])[0]!;
    expect(grave).toMatchObject({ severity: 'critique', sensitive: true });
    expect(issueContent(grave, RUN).body).not.toContain('next');
  });
});

describe('synchronisation des issues', () => {
  it('crée une issue par nouveau problème, sans doublon', async () => {
    const { api, created } = fakeApi([{ number: 1, body: issueContent(unit(finding()), RUN).body }, { number: 2, body: 'issue sans empreinte' }]);
    const res = await syncIssues(api, [finding(), secret, { ...secret }], RUN);
    expect(res).toMatchObject({ created: [101], alreadyOpen: 2, deferred: 0, closed: [] });
    expect(created[0]?.title).toBe('Secu-Echo : problème critique détecté');
    expect(api.ensureLabel).toHaveBeenCalledWith('secu-echo');
  });

  it('limite le nombre d’issues par exécution', async () => {
    const many = Array.from({ length: MAX_NEW_ISSUES + 3 }, (_, i) => finding({ fingerprint: `f${i}` }));
    expect((await syncIssues(fakeApi().api, many, RUN)).deferred).toBe(3);
  });

  it('ferme les issues résolues ou ignorées, jamais celles des secrets ni des contrôles partiels (TS-15)', async () => {
    const body = (f: Finding) => issueContent(unit(f), RUN).body;
    const resolved = finding({ fingerprint: 'e1' });
    const nowIgnored = finding({ fingerprint: 'c1' });
    const depPartial = dep('GHSA-z', 'moyen');
    const legacySecret = '…Révoquez… <!-- secu-echo:fingerprint=a1d5ec -->';
    const legacyDep = '`SE-DEP-NPM-VULNERABLE` <!-- secu-echo:fingerprint=a1dde9 -->';
    const { api, closed } = fakeApi([
      { number: 1, body: body(resolved) },
      { number: 2, body: body(nowIgnored) },
      { number: 3, body: body(secret) },
      { number: 4, body: body(depPartial) },
      { number: 5, body: legacySecret },
      { number: 6, body: legacyDep },
      { number: 7, body: body(finding()) },
    ]);
    const res = await syncIssues(api, [finding()], RUN, { ignored: [nowIgnored], partialFamilies: new Set(['dependency']) });
    expect(res.closed).toEqual([1, 2]);
    expect(closed[0]?.comment).toContain("n'est plus détecté");
    expect(closed[1]?.comment).toContain('ignoré');
    // Sans contrôle partiel, l'ancienne issue de dépendance (MVP) est fermée
    const again = fakeApi([{ number: 6, body: legacyDep }]);
    expect((await syncIssues(again.api, [], RUN)).closed).toEqual([6]);
    // Fermeture désactivée
    const off = fakeApi([{ number: 1, body: body(resolved) }]);
    expect((await syncIssues(off.api, [], RUN, { closeResolved: false })).closed).toEqual([]);
    expect(off.api.listOpenIssues).not.toHaveBeenCalled();
  });

  it("n'ouvre des issues que sur un push vers la branche par défaut", () => {
    expect(shouldCreateIssues('push', 'refs/heads/main', 'main', true)).toBe(true);
    expect(shouldCreateIssues('pull_request', 'refs/pull/3/merge', 'main', true)).toBe(false);
    expect(shouldCreateIssues('push', 'refs/heads/feature', 'main', true)).toBe(false);
    expect(shouldCreateIssues('push', 'refs/heads/main', 'main', false)).toBe(false);
    expect(shouldCreateIssues('push', 'refs/heads/main', undefined, true)).toBe(false);
  });

  it("l'adaptateur Octokit crée le label manquant, pagine, ignore les PR et ferme avec commentaire", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ number: i, body: `b${i}` }));
    const octokit: OctokitLike = {
      rest: {
        issues: {
          getLabel: vi.fn(async () => {
            throw Object.assign(new Error('Not Found'), { status: 404 });
          }),
          createLabel: vi.fn(async () => ({})),
          listForRepo: vi.fn(async ({ page }) => ({
            data: page === 1 ? page1 : [{ number: 200, body: null }, { number: 201, body: 'pr', pull_request: {} }],
          })),
          create: vi.fn(async () => ({ data: { number: 7 } })),
          createComment: vi.fn(async () => ({})),
          update: vi.fn(async () => ({})),
        },
      },
    };
    const api = octokitIssuesApi(octokit, 'o', 'r');
    await api.ensureLabel('secu-echo');
    expect(octokit.rest.issues.createLabel).toHaveBeenCalled();
    expect(await api.listOpenIssues('secu-echo')).toHaveLength(101);
    expect(await api.createIssue('t', 'b', ['secu-echo'])).toBe(7);
    await api.closeIssue(7, 'fini');
    expect(octokit.rest.issues.update).toHaveBeenCalledWith({ owner: 'o', repo: 'r', issue_number: 7, state: 'closed', state_reason: 'completed' });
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
