/**
 * Tests d'intégration de l'analyse complète, dont le test global anti-fuite :
 * aucune valeur de secret ne doit apparaître dans les sorties.
 */
import { mkdtemp, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { analyze } from '../src/analyze.js';
import { resolveHistoryRange, saveHistoryState, type CacheApi } from '../src/github/history-cache.js';
import { renderHtml } from '../src/report/html.js';
import { buildReport, renderJson, renderMarkdown } from '../src/report/markdown.js';
import { FAKE, TempRepo } from './helpers.js';

async function vulnerableRepo(): Promise<TempRepo> {
  const repo = await TempRepo.create();
  await repo.write('src/config.ts', `export const key = "${FAKE.aws}";\n`);
  await repo.write('src/db.ts', `const url = "postgres://app:${FAKE.dbPassword}@db/app";\n`);
  repo.commit('secrets');
  await repo.write('src/db.ts', 'const url = process.env.DATABASE_URL;\n');
  await repo.write('src/app.component.ts', 'this.html = this.sanitizer.bypassSecurityTrustHtml(data);\n');
  await repo.write(
    '.github/workflows/ci.yml',
    'on: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n',
  );
  await repo.write('tests/fixtures/fake.ts', `k = "${FAKE.github}"\n`);
  await repo.write('.secu-echo.yml', 'exclude: ["tests/fixtures/**"]\nignore:\n  - rule: SE-WF-PERMISSIONS-MISSING\n    reason: workflow de démonstration\n');
  repo.commit('suite');
  return repo;
}

describe('analyse complète', () => {
  it('combine arbre, historique, SAST, workflows et configuration', async () => {
    const repo = await vulnerableRepo();
    const res = await analyze({ root: repo.dir, historyRange: 'all' });
    expect(res.historyCompleted).toBe(true);
    expect(res.active.map((f) => f.ruleId).sort()).toEqual([
      'SE-SAST-TS-XSS-BYPASS',
      'SE-SECRET-AWS-ACCESS-KEY',
      'SE-SECRET-DATABASE-URL',
      'SE-WF-ACTION-NOT-PINNED',
    ]);
    expect(res.ignored.map((i) => i.finding.ruleId)).toEqual(['SE-WF-PERMISSIONS-MISSING']);
    expect(res.active.find((f) => f.ruleId === 'SE-SECRET-DATABASE-URL')?.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('TEST ANTI-FUITE : aucune valeur de secret dans le rapport (Markdown, JSON) ni les problèmes', async () => {
    const repo = await vulnerableRepo();
    const res = await analyze({ root: repo.dir, historyRange: 'all' });
    expect(res.secretValues).toEqual(new Set([FAKE.aws, FAKE.dbPassword]));
    const report = buildReport({ repository: 'o/r', commit: 'a'.repeat(40), findings: res.active, ignored: res.ignored, partialChecks: res.partialChecks });
    const outputs = [renderMarkdown(report), renderJson(report), renderHtml(report), JSON.stringify(res.active), JSON.stringify(res.ignored)];
    for (const out of outputs) {
      for (const secret of Object.values(FAKE)) expect(out).not.toContain(secret);
    }
  });

  it('signale un clone superficiel et une configuration invalide', async () => {
    const origin = await vulnerableRepo();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'se-shallow-'));
    origin.git('clone', '-q', '--depth', '1', `file://${origin.dir}`, dir);
    const shallow = new TempRepo(dir);
    await shallow.write('.secu-echo.yml', 'ignore:\n  - rule: X\n');
    const res = await analyze({ root: dir, historyRange: 'all' });
    expect(res.partialChecks.map((p) => p.check)).toContain('Historique git');
    expect(res.configError).toMatch(/invalide/);
  });

  it("transforme une erreur d'historique en contrôle partiel", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'se-nogit-'));
    const res = await analyze({ root: dir, historyRange: 'all' });
    expect(res.historyCompleted).toBe(false);
    expect(res.partialChecks[0]?.reason).toMatch(/analyse impossible/);
  });
});

describe('cache de l’historique (incrémental)', () => {
  it('analyse tout sans cache, puis seulement les nouveaux commits', async () => {
    const repo = await TempRepo.create();
    await repo.write('a.txt', '1');
    const sha = repo.commit('init');
    const stateDir = path.join(await mkdtemp(path.join(os.tmpdir(), 'se-state-')), 'state');
    const store = new Map<string, boolean>();
    const api: CacheApi = {
      restoreCache: vi.fn(async () => (store.size > 0 ? 'secu-echo-history-x' : undefined)),
      saveCache: vi.fn(async (_p, key) => {
        store.set(key, true);
        return 1;
      }),
    };
    expect(await resolveHistoryRange(repo.dir, stateDir, api)).toBe('all');
    await saveHistoryState(stateDir, sha, '42', api);
    expect(api.saveCache).toHaveBeenCalledWith([stateDir], `secu-echo-history-${sha}-42`);
    expect(await resolveHistoryRange(repo.dir, stateDir, api)).toBe(`${sha}..HEAD`);
  });

  it('revient à une analyse complète si le commit mémorisé est inconnu ou si le cache échoue', async () => {
    const repo = await TempRepo.create();
    await repo.write('a.txt', '1');
    repo.commit('init');
    const stateDir = path.join(await mkdtemp(path.join(os.tmpdir(), 'se-state-')), 'state');
    await mkdir(stateDir, { recursive: true });
    const api: CacheApi = { restoreCache: async () => 'hit', saveCache: async () => 1 };
    await saveHistoryState(stateDir, 'f'.repeat(40), '1', api);
    expect(await resolveHistoryRange(repo.dir, stateDir, api)).toBe('all');
    const broken: CacheApi = { restoreCache: async () => { throw new Error('pas de service de cache'); }, saveCache: async () => 1 };
    expect(await resolveHistoryRange(repo.dir, stateDir, broken)).toBe('all');
  });
});
