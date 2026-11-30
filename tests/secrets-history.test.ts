import { describe, expect, it } from 'vitest';
import { buildExcluder } from '../src/config.js';
import { loadRules } from '../src/rules/loader.js';
import { listFiles, readFiles, isBinary } from '../src/scanners/files.js';
import { gitLogArgs, scanHistory } from '../src/scanners/history.js';
import { scanSecrets } from '../src/scanners/secrets.js';
import { FAKE, TempRepo } from './helpers.js';

const rules = await loadRules();
const noExclusion = buildExcluder({ exclude: [], ignore: [] });

describe('secrets — arbre actuel (US-04)', () => {
  it('détecte un secret par type et ignore les exemples documentés', async () => {
    const repo = await TempRepo.create();
    await repo.write('config/aws.ts', `export const k = "${FAKE.aws}";\nexport const ex = "AKIAIOSFODNN7EXAMPLE";\n`);
    await repo.write('scripts/deploy.sh', `TOKEN=${FAKE.github}\n`);
    await repo.write('.env', 'X=1\n');
    await repo.write('.env.example', 'X=\n');
    repo.commit('init');

    const files = await readFiles(repo.dir, await listFiles(repo.dir, noExclusion));
    const { findings, values } = scanSecrets(rules, files);

    expect(findings.map((f) => [f.ruleId, f.file, f.line]).sort()).toEqual([
      ['SE-SECRET-AWS-ACCESS-KEY', 'config/aws.ts', 1],
      ['SE-SECRET-ENV-FILE', '.env', undefined],
      ['SE-SECRET-GITHUB-TOKEN', 'scripts/deploy.sh', 1],
    ]);
    expect(findings.find((f) => f.ruleId === 'SE-SECRET-AWS-ACCESS-KEY')?.severity).toBe('critique');
    expect(findings.every((f) => f.sensitive)).toBe(true);
    expect(values).toEqual(new Set([FAKE.aws, FAKE.github]));
  });

  it("l'empreinte ne dépend pas du numéro de ligne", async () => {
    const files1 = [{ path: 'a.ts', content: `k = "${FAKE.aws}"` }];
    const files2 = [{ path: 'a.ts', content: `// commentaire\n\nk = "${FAKE.aws}"` }];
    expect(scanSecrets(rules, files1).findings[0]?.fingerprint).toBe(scanSecrets(rules, files2).findings[0]?.fingerprint);
  });

  it('ignore les fichiers binaires et exclus', async () => {
    expect(isBinary(Buffer.from([0x50, 0x00, 0x4b]))).toBe(true);
    const repo = await TempRepo.create();
    await repo.write('node_modules/x/index.js', `k = "${FAKE.aws}"`);
    await repo.write('img.bin', `\u0000${FAKE.aws}`);
    repo.commit('init');
    const files = await readFiles(repo.dir, await listFiles(repo.dir, noExclusion));
    expect(scanSecrets(rules, files).findings).toEqual([]);
  });
});

describe('secrets — historique git (US-05)', () => {
  it('détecte un secret ajouté puis supprimé, avec son commit d’apparition', async () => {
    const repo = await TempRepo.create();
    await repo.write('README.md', '# projet\n');
    repo.commit('init');
    await repo.write('src/db.ts', `// connexion\nconst url = "postgres://app:${FAKE.dbPassword}@db.example.com/app";\n`);
    const commitA = repo.commit('ajout db');
    await repo.write('src/db.ts', '// connexion\nconst url = process.env.DATABASE_URL;\n');
    repo.commit('retrait du secret');

    const res = await scanHistory(repo.dir, rules, { range: 'all', isExcluded: noExclusion, knownValues: new Set() });
    expect(res.commitsScanned).toBe(3);
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]).toMatchObject({ ruleId: 'SE-SECRET-DATABASE-URL', file: 'src/db.ts', line: 2, commit: commitA });
    expect(res.values).toEqual(new Set([FAKE.dbPassword]));
  });

  it("n'analyse que les nouveaux commits en mode incrémental", async () => {
    const repo = await TempRepo.create();
    await repo.write('a.ts', `k = "${FAKE.aws}"\n`);
    const first = repo.commit('ancien secret');
    await repo.write('b.sh', `T=${FAKE.github}\n`);
    repo.commit('nouveau secret');

    const res = await scanHistory(repo.dir, rules, { range: `${first}..HEAD`, isExcluded: noExclusion, knownValues: new Set() });
    expect(res.commitsScanned).toBe(1);
    expect(res.findings.map((f) => f.ruleId)).toEqual(['SE-SECRET-GITHUB-TOKEN']);
  });

  it("ne duplique pas un secret encore présent dans l'arbre, ni un .env encore versionné", async () => {
    const repo = await TempRepo.create();
    await repo.write('a.ts', `k = "${FAKE.aws}"\n`);
    await repo.write('.env', 'X=1\n');
    repo.commit('init');
    const res = await scanHistory(repo.dir, rules, {
      range: 'all',
      isExcluded: noExclusion,
      knownValues: new Set([FAKE.aws]),
      knownFiles: new Set(['SE-SECRET-ENV-FILE:.env']),
    });
    expect(res.findings).toEqual([]);
  });

  it('signale un .env supprimé depuis', async () => {
    const repo = await TempRepo.create();
    await repo.write('.env', 'X=1\n');
    const c = repo.commit('oups');
    await repo.remove('.env');
    repo.commit('retrait');
    const res = await scanHistory(repo.dir, rules, { range: 'all', isExcluded: noExclusion, knownValues: new Set() });
    expect(res.findings).toEqual([expect.objectContaining({ ruleId: 'SE-SECRET-ENV-FILE', file: '.env', commit: c })]);
  });

  it('respecte les exclusions et remonte une erreur git explicite', async () => {
    const repo = await TempRepo.create();
    await repo.write('fixtures/a.ts', `k = "${FAKE.aws}"\n`);
    repo.commit('init');
    const excl = buildExcluder({ exclude: ['fixtures/**'], ignore: [] });
    expect((await scanHistory(repo.dir, rules, { range: 'all', isExcluded: excl, knownValues: new Set() })).findings).toEqual([]);
    await expect(scanHistory(repo.dir, rules, { range: 'inconnu..HEAD', isExcluded: excl, knownValues: new Set() })).rejects.toThrow(/git log a échoué/);
    expect(gitLogArgs('all')).toContain('--all');
  });
});
