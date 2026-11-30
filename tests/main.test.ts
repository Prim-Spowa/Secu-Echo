/**
 * Point d'entrée de l'action (US-01, US-18) avec la boîte à outils GitHub simulée :
 * statut du check, sorties, résumé sans fuite, issues uniquement sur la branche par défaut.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE, TempRepo } from './helpers.js';

const state = vi.hoisted(() => ({
  inputs: {} as Record<string, string>,
  outputs: {} as Record<string, string>,
  failed: [] as string[],
  secrets: [] as string[],
  summary: '',
  context: {} as Record<string, unknown>,
  issuesCreated: 0,
  logs: '',
}));

vi.mock('@actions/core', () => ({
  getInput: (n: string) => state.inputs[n] ?? '',
  setOutput: (k: string, v: string) => (state.outputs[k] = v),
  setFailed: (m: string) => state.failed.push(m),
  setSecret: (v: string) => state.secrets.push(v),
  info: (m: string) => void (state.logs += `${m}\n`),
  startGroup: () => {},
  endGroup: () => {},
  warning: () => {},
  summary: { addRaw: (md: string) => ({ write: async () => void (state.summary += md) }) },
}));
vi.mock('@actions/cache', () => ({ restoreCache: async () => undefined, saveCache: async () => 1 }));
vi.mock('@actions/artifact', () => ({
  DefaultArtifactClient: class {
    async uploadArtifact() {
      throw new Error('pas de runtime Actions');
    }
  },
}));
vi.mock('@actions/github', () => ({
  get context() {
    return state.context;
  },
  getOctokit: () => ({
    request: async (route: string) => {
      if (route.includes('/rules/branches/')) return { status: 200, data: [] };
      if (route.includes('/protection')) throw Object.assign(new Error('Not Found'), { status: 404 });
      if (route.includes('/vulnerability-alerts')) return { status: 204, data: undefined };
      if (route === 'GET /repos/{owner}/{repo}') return { status: 200, data: {} };
      if (route.startsWith('GET /repos/{owner}/{repo}/pulls')) return { status: 200, data: [] };
      throw Object.assign(new Error(`non simulé : ${route}`), { status: 500 });
    },
    rest: {
      issues: {
        getLabel: async () => ({}),
        createLabel: async () => ({}),
        listForRepo: async () => ({ data: [] }),
        create: async () => ({ data: { number: ++state.issuesCreated } }),
        createComment: async () => ({}),
        update: async () => ({}),
      },
    },
  }),
}));

const { run } = await import('../src/main.js');

async function setupRepo(withSecret: boolean): Promise<TempRepo> {
  const repo = await TempRepo.create();
  await repo.write('src/app.ts', withSecret ? `export const k = "${FAKE.aws}";\n` : 'export const k = 1;\n');
  await repo.write('.github/workflows/ci.yml', 'on: push\npermissions:\n  contents: read\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: a/b@v1\n');
  repo.commit('init');
  return repo;
}

function configure(repo: TempRepo, eventName: string, ref: string) {
  process.env.GITHUB_WORKSPACE = repo.dir;
  process.env.RUNNER_TEMP = repo.dir + '-runner';
  state.inputs = { 'fail-on': 'critique', token: 't', 'resolve-maven': 'false' };
  state.context = {
    repo: { owner: 'Prim-Spowa', repo: 'demo' },
    sha: repo.git('rev-parse', 'HEAD'),
    runId: 42,
    serverUrl: 'https://github.com',
    eventName,
    ref,
    payload: { repository: { default_branch: 'main' } },
  };
}

describe('run()', () => {
  beforeEach(() => {
    Object.assign(state, { outputs: {}, failed: [], secrets: [], summary: '', issuesCreated: 0, logs: '' });
  });

  it('échoue en cas de secret, masque sa valeur et ouvre les issues sur un push vers main', async () => {
    const repo = await setupRepo(true);
    configure(repo, 'push', 'refs/heads/main');
    await run();
    expect(state.outputs.grade).toBe('F');
    expect(state.outputs['findings-count']).toBe('2');
    expect(state.failed[0]).toMatch(/note F, 1 problème\(s\) de gravité « critique »/);
    expect(state.secrets).toEqual([FAKE.aws]);
    expect(state.summary).toContain('SE-SECRET-AWS-ACCESS-KEY');
    expect(state.summary).not.toContain(FAKE.aws);
    expect(state.logs).toContain('SE-SECRET-AWS-ACCESS-KEY');
    expect(state.logs).not.toContain(FAKE.aws);
    expect(state.issuesCreated).toBe(2);
  });

  it("réussit sans problème critique et n'ouvre pas d'issue sur une PR", async () => {
    const repo = await setupRepo(false);
    configure(repo, 'pull_request', 'refs/pull/1/merge');
    await run();
    expect(state.outputs.grade).toBe('B');
    expect(state.failed).toEqual([]);
    expect(state.issuesCreated).toBe(0);
  });

  it('avec admin-token : réglages contrôlés (branche non protégée) et jeton masqué', async () => {
    const repo = await setupRepo(false);
    configure(repo, 'pull_request', 'refs/pull/1/merge');
    state.inputs['admin-token'] = 'jeton-admin';
    await run();
    expect(state.secrets).toContain('jeton-admin');
    expect(state.summary).toContain('SE-SET-BRANCH-PROTECTION');
    expect(state.summary).toContain('secret scanning, push protection');
    expect(state.outputs.grade).toBe('C');
    expect(state.summary).not.toContain('Corrections automatiques'); // pas sur une PR
  });

  it('respecte fail-on et signale une entrée invalide', async () => {
    const repo = await setupRepo(false);
    configure(repo, 'push', 'refs/heads/main');
    state.inputs['fail-on'] = 'moyen';
    await run();
    expect(state.failed[0]).toMatch(/gravité « moyen »/);
    state.failed = [];
    state.inputs['fail-on'] = 'n-importe';
    await run();
    expect(state.failed[0]).toMatch(/Secu-Echo a échoué : Entrée fail-on invalide/);
  });
});
