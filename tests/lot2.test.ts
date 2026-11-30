/** Lot 2 : réglages du dépôt (US-09/10) et PR de correction (US-22/23). */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Finding } from '../src/findings.js';
import {
  branchForPackage,
  bumpPomVersion,
  dependencyChanges,
  isDirectNpmDependency,
  octokitFixApi,
  openFixPullRequests,
  parseUses,
  planDependencyFixes,
  planWorkflowFixes,
  type FixApi,
} from '../src/github/fixes.js';
import { loadRules } from '../src/rules/loader.js';
import { scanCode } from '../src/scanners/code.js';
import { octokitSettingsApi, scanSettings, type SettingsApi } from '../src/scanners/settings.js';
import { TempRepo } from './helpers.js';

const rules = await loadRules();

// ───────────── Réglages ─────────────

function settingsApi(over: Partial<SettingsApi> = {}): SettingsApi {
  return {
    getSecurityAndAnalysis: vi.fn(async () => ({ secret_scanning: { status: 'disabled' }, secret_scanning_push_protection: { status: 'enabled' } })),
    getBranchRuleTypes: vi.fn(async () => []),
    getClassicProtection: vi.fn(async () => 'absent' as const),
    getVulnerabilityAlerts: vi.fn(async () => 'absent' as const),
    ...over,
  };
}

describe('réglages du dépôt (US-09, US-10)', () => {
  it('avec admin-token : signale branche non protégée, Dependabot et secret scanning', async () => {
    const res = await scanSettings(settingsApi(), 'o/r', 'main', true);
    expect(res.findings.map((f) => [f.ruleId, f.severity])).toEqual([
      ['SE-SET-BRANCH-PROTECTION', 'eleve'],
      ['SE-SET-DEPENDABOT-ALERTS', 'moyen'],
      ['SE-SET-SECRET-SCANNING', 'moyen'],
    ]);
    expect(res.findings[0]?.title).toContain('« main »');
    expect(res.partialChecks).toEqual([]);
  });

  it('un ruleset protège la branche ; tout activé = aucun problème', async () => {
    const api = settingsApi({
      getBranchRuleTypes: vi.fn(async () => ['pull_request', 'required_status_checks']),
      getVulnerabilityAlerts: vi.fn(async () => 'ok' as const),
      getSecurityAndAnalysis: vi.fn(async () => ({ secret_scanning: { status: 'enabled' } })),
    });
    const res = await scanSettings(api, 'o/r', 'main', true);
    expect(res.findings).toEqual([]);
    expect(api.getClassicProtection).not.toHaveBeenCalled();
  });

  it('sans admin-token : contrôle partiel explicite, aucune fausse alerte', async () => {
    const api = settingsApi();
    const res = await scanSettings(api, 'o/r', 'main', false);
    expect(res.findings).toEqual([]);
    expect(api.getClassicProtection).not.toHaveBeenCalled();
    expect(res.partialChecks[0]).toMatchObject({ check: 'Réglages du dépôt', family: 'settings' });
    expect(res.partialChecks[0]?.reason).toMatch(/protection classique de branche, alertes Dependabot, secret scanning, push protection.*admin-token/);
  });

  it('droits insuffisants malgré le jeton : partiel', async () => {
    const api = settingsApi({
      getBranchRuleTypes: vi.fn(async () => { throw new Error('404'); }),
      getClassicProtection: vi.fn(async () => 'forbidden' as const),
      getVulnerabilityAlerts: vi.fn(async () => 'forbidden' as const),
      getSecurityAndAnalysis: vi.fn(async () => undefined),
    });
    const res = await scanSettings(api, 'o/r', 'main', true);
    expect(res.findings).toEqual([]);
    expect(res.partialChecks[0]?.reason).toMatch(/n’a pas les droits/);
  });

  it("l'adaptateur Octokit traduit les codes HTTP", async () => {
    const request = vi.fn(async (route: string) => {
      if (route.endsWith('/protection')) throw Object.assign(new Error('Not Found'), { status: 404 });
      if (route.endsWith('/vulnerability-alerts')) throw Object.assign(new Error('Forbidden'), { status: 403 });
      if (route.includes('/rules/branches/')) return { status: 200, data: [{ type: 'deletion' }] };
      return { status: 200, data: { security_and_analysis: { secret_scanning: { status: 'enabled' } } } };
    });
    const api = octokitSettingsApi(request, 'o', 'r');
    expect(await api.getClassicProtection('main')).toBe('absent');
    expect(await api.getVulnerabilityAlerts()).toBe('forbidden');
    expect(await api.getBranchRuleTypes('main')).toEqual(['deletion']);
    expect(await api.getSecurityAndAnalysis()).toEqual({ secret_scanning: { status: 'enabled' } });
  });
});

// ───────────── PR de correction des workflows ─────────────

const WORKFLOW = `name: CI
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4 # node
      - uses: github/codeql-action/init@v3
      - uses: docker://alpine:3.20
  deploy:
    runs-on: ubuntu-latest
    permissions: write-all
    steps:
      - run: echo ok
`;

describe('PR de correction des workflows (US-22)', () => {
  it('épingle par SHA, remplace write-all et ajoute des permissions minimales', async () => {
    const findings = scanCode(rules, [{ path: '.github/workflows/ci.yml', content: WORKFLOW }]);
    const sha = (s: string) => createHash('sha1').update(s).digest('hex');
    const resolve = vi.fn(async (owner: string, repo: string, ref: string) => sha(`${owner}/${repo}@${ref}`));
    const { changes, notes } = await planWorkflowFixes(findings, async () => WORKFLOW, resolve);
    const out = changes[0]!.content;
    expect(out).toContain(`- uses: actions/checkout@${sha('actions/checkout@v4')} # v4`);
    expect(out).toContain(`- uses: actions/setup-node@${sha('actions/setup-node@v4')} # node`);
    expect(out).toContain(`- uses: github/codeql-action/init@${sha('github/codeql-action@v3')} # v3`);
    expect(out).toContain('docker://alpine:3.20');
    expect(out).toContain('    permissions:\n      contents: read\n    steps:\n      - run: echo ok');
    expect(out).toMatch(/^permissions:\n {2}contents: read\n\njobs:/m);
    expect(notes[0]).toMatch(/docker:\/\/alpine:3\.20.*non épinglé automatiquement/);
    expect(resolve).toHaveBeenCalledTimes(3);
    // Le résultat est conforme aux règles de Secu-Echo
    const after = scanCode(rules, [{ path: '.github/workflows/ci.yml', content: out }]).map((f) => f.detail ?? f.ruleId);
    expect(after).toEqual(['docker://alpine:3.20']);
  });

  it('signale une référence impossible à résoudre', async () => {
    const findings = scanCode(rules, [{ path: '.github/workflows/ci.yml', content: 'on: push\npermissions:\n  contents: read\njobs:\n  b:\n    runs-on: x\n    steps:\n      - uses: a/b@v9\n' }]);
    const { changes, notes } = await planWorkflowFixes(findings, async () => 'x', async () => { throw new Error('404'); });
    expect(changes).toEqual([]);
    expect(parseUses('pas-une-action')).toBeUndefined();
    expect(notes).toEqual([]); // la ligne 8 n'existe pas dans « x » : rien à faire
  });
});

// ───────────── PR de montée de version ─────────────

const dep = (name: string, version: string, vulnId: string, fixed: string | undefined, ecosystem: 'npm' | 'Maven' = 'npm', file = 'package-lock.json'): Finding => ({
  ruleId: ecosystem === 'npm' ? 'SE-DEP-NPM-VULNERABLE' : 'SE-DEP-MAVEN-VULNERABLE',
  family: 'dependency',
  severity: 'moyen',
  title: `Dépendance vulnérable ${name}@${version}`,
  file,
  sensitive: false,
  recommendation: 'r',
  fingerprint: `${name}${vulnId}`,
  package: { ecosystem, name, version, vulnId, fixed },
});

describe('PR de montée de version (US-23)', () => {
  it('prévoit une PR par paquet avec la version qui corrige tout', () => {
    const plans = planDependencyFixes([dep('next', '14.2.35', 'A', '15.5.10'), dep('next', '14.2.35', 'B', '15.5.28'), dep('lodash', '4.17.20', 'C', '4.17.21'), dep('sans-fix', '1.0.0', 'D', undefined)]);
    expect(plans.map((p) => [p.name, p.to, p.majorBump, p.branch])).toEqual([
      ['next', '15.5.28', true, 'secu-echo/fix-dep-next'],
      ['lodash', '4.17.21', false, 'secu-echo/fix-dep-lodash'],
    ]);
    expect(branchForPackage('@angular/core')).toBe('secu-echo/fix-dep-angular-core');
  });

  it('modifie un pom.xml (version littérale ou propriété), sinon refuse', () => {
    const pom = `<project><properties><log4j.version>2.14.1</log4j.version></properties><dependencies>
<dependency><groupId>org.apache.logging.log4j</groupId><artifactId>log4j-core</artifactId><version>\${log4j.version}</version></dependency>
<dependency><groupId>com.h2database</groupId><artifactId>h2</artifactId><version>2.1.210</version></dependency>
<dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
</dependencies></project>`;
    expect(bumpPomVersion(pom, 'org.apache.logging.log4j:log4j-core', '2.17.1')).toContain('<log4j.version>2.17.1</log4j.version>');
    expect(bumpPomVersion(pom, 'com.h2database:h2', '2.2.220')).toContain('<artifactId>h2</artifactId><version>2.2.220</version>');
    expect(bumpPomVersion(pom, 'org.springframework.boot:spring-boot-starter-web', '3.3.0')).toBeUndefined();
    expect(bumpPomVersion(pom.replace('<log4j.version>2.14.1</log4j.version>', ''), 'org.apache.logging.log4j:log4j-core', '2.17.1')).toBeUndefined();
  });

  it('npm : dépendance directe mise à jour sans scripts, fichiers restaurés ; transitive refusée', async () => {
    const repo = await TempRepo.create();
    await repo.write('web/package.json', JSON.stringify({ dependencies: { lodash: '^4.17.20' } }, null, 2));
    await repo.write('web/package-lock.json', '{"lockfileVersion":3}');
    const npm = vi.fn(async (dir: string, args: string[]) => {
      expect(args).toEqual(['install', 'lodash@4.17.21', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
      await repo.write(path.relative(repo.dir, path.join(dir, 'package.json')), JSON.stringify({ dependencies: { lodash: '^4.17.21' } }, null, 2));
      await repo.write(path.relative(repo.dir, path.join(dir, 'package-lock.json')), '{"lockfileVersion":3,"nouveau":true}');
    });
    const plan = planDependencyFixes([dep('lodash', '4.17.20', 'C', '4.17.21', 'npm', 'web/package-lock.json')])[0]!;
    const changes = await dependencyChanges(repo.dir, plan, npm);
    expect(Array.isArray(changes) && changes.map((c) => c.path)).toEqual(['web/package.json', 'web/package-lock.json']);
    expect(await readFile(path.join(repo.dir, 'web/package.json'), 'utf8')).toContain('^4.17.20'); // restauré
    const transitive = planDependencyFixes([dep('tinypool', '1.1.1', 'T', '2.1.2', 'npm', 'web/package-lock.json')])[0]!;
    expect(await dependencyChanges(repo.dir, transitive, npm)).toMatch(/transitive/);
    const failing = vi.fn(async () => { throw new Error('ERESOLVE peer dep\nlong'); });
    expect(await dependencyChanges(repo.dir, plan, failing)).toBe('npm install a échoué : ERESOLVE peer dep');
    expect(isDirectNpmDependency('{', 'x')).toBe(false);
  });

  it('Maven : pom modifié ou raison du refus', async () => {
    const repo = await TempRepo.create();
    await repo.write('pom.xml', '<project><dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId><version>1.0.0</version></dependency></dependencies></project>');
    const ok = await dependencyChanges(repo.dir, planDependencyFixes([dep('g:a', '1.0.0', 'M', '1.0.5', 'Maven', 'pom.xml')])[0]!);
    expect(Array.isArray(ok) && ok[0]?.content).toContain('<version>1.0.5</version>');
    expect(await dependencyChanges(repo.dir, planDependencyFixes([dep('g:b', '1.0.0', 'M', '1.0.5', 'Maven', 'pom.xml')])[0]!)).toMatch(/non déclarée/);
  });
});

// ───────────── Orchestration ─────────────

describe('ouverture des PR de correction', () => {
  async function setup() {
    const repo = await TempRepo.create();
    await repo.write('.github/workflows/ci.yml', WORKFLOW);
    await repo.write('package.json', JSON.stringify({ dependencies: { lodash: '^4.17.20', a: '1.0.0', b: '1.0.0', c: '1.0.0', d: '1.0.0', e: '1.0.0' } }));
    const findings = [
      ...scanCode(rules, [{ path: '.github/workflows/ci.yml', content: WORKFLOW }]),
      dep('lodash', '4.17.20', 'L', '4.17.21', 'npm', 'package.json'),
      ...['a', 'b', 'c', 'd', 'e'].map((n) => dep(n, '1.0.0', `V${n}`, '1.0.1', 'npm', 'package.json')),
    ];
    const api: FixApi = {
      openPullRequestExists: vi.fn(async (branch: string) => branch === 'secu-echo/fix-dep-a'),
      createFixPullRequest: vi.fn(async (branch: string) => `https://github.com/o/r/pull/${branch}`),
      resolveActionSha: vi.fn(async () => 'f'.repeat(40)),
    };
    const npm = vi.fn(async (dir: string, args: string[]) => {
      const name = args[1]!.split('@')[0]!;
      await repo.write('package.json', JSON.stringify({ dependencies: { [name]: 'nouvelle' } }));
      void dir;
    });
    return { repo, findings, api, npm };
  }

  it('ouvre la PR workflows et au plus 5 PR de dépendances, sans doublon', async () => {
    const { repo, findings, api, npm } = await setup();
    const res = await openFixPullRequests(api, { root: repo.dir, findings, canEditWorkflows: true, runUrl: 'RUN', npm });
    expect(res.opened).toEqual([
      'https://github.com/o/r/pull/secu-echo/fix-workflows',
      'https://github.com/o/r/pull/secu-echo/fix-dep-lodash',
      'https://github.com/o/r/pull/secu-echo/fix-dep-b',
      'https://github.com/o/r/pull/secu-echo/fix-dep-c',
      'https://github.com/o/r/pull/secu-echo/fix-dep-d',
      'https://github.com/o/r/pull/secu-echo/fix-dep-e',
    ]);
    expect(res.skipped).toContain('a : PR secu-echo/fix-dep-a déjà ouverte');
    const [, , title, body] = vi.mocked(api.createFixPullRequest).mock.calls[1]!;
    expect(title).toBe('Secu-Echo : lodash 4.17.20 → 4.17.21');
    expect(body).toContain("n'est jamais fusionnée automatiquement");
  });

  it('sans admin-token : pas de PR workflows, mais une explication', async () => {
    const { repo, api, npm } = await setup();
    const findings = scanCode(rules, [{ path: '.github/workflows/ci.yml', content: WORKFLOW }]);
    const res = await openFixPullRequests(api, { root: repo.dir, findings, canEditWorkflows: false, runUrl: 'RUN', npm });
    expect(res.opened).toEqual([]);
    expect(res.skipped[0]).toMatch(/admin-token/);
  });

  it("l'adaptateur Octokit crée la branche, écrit les fichiers et ouvre la PR", async () => {
    const calls: string[] = [];
    const request = vi.fn(async (route: string, params?: Record<string, unknown>) => {
      calls.push(route);
      if (route.startsWith('GET /repos/{owner}/{repo}/git/ref/')) return { status: 200, data: { object: { sha: 'base' } } };
      if (route.startsWith('POST /repos/{owner}/{repo}/git/refs')) throw Object.assign(new Error('exists'), { status: 422 });
      if (route.startsWith('GET /repos/{owner}/{repo}/contents/')) {
        if (params?.path === 'nouveau.txt') throw Object.assign(new Error('nf'), { status: 404 });
        return { status: 200, data: { sha: 'filesha' } };
      }
      if (route.startsWith('POST /repos/{owner}/{repo}/pulls')) return { status: 201, data: { html_url: 'https://pr' } };
      if (route.startsWith('GET /repos/{owner}/{repo}/pulls')) return { status: 200, data: [{}] };
      if (route.startsWith('GET /repos/{owner}/{repo}/commits/')) return { status: 200, data: { sha: 'c'.repeat(40) } };
      return { status: 200, data: {} };
    });
    const api = octokitFixApi(request, 'o', 'r', 'main');
    expect(await api.openPullRequestExists('b')).toBe(true);
    expect(await api.resolveActionSha('actions', 'checkout', 'v4')).toBe('c'.repeat(40));
    const url = await api.createFixPullRequest('b', [{ path: 'a.txt', content: 'x' }, { path: 'nouveau.txt', content: 'y' }], 't', 'b', 'm');
    expect(url).toBe('https://pr');
    expect(calls).toContain('PATCH /repos/{owner}/{repo}/git/refs/{ref}');
    const puts = request.mock.calls.filter(([r]) => r.startsWith('PUT'));
    expect(puts.map(([, p]) => (p as { sha?: string }).sha)).toEqual(['filesha', undefined]);
  });
});

