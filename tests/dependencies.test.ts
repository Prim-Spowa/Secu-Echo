/**
 * Contrôle des dépendances (US-07, US-08). Aucun appel réseau : les réponses
 * d'OSV.dev sont simulées à partir d'exemples au format réel de l'API.
 */
import { describe, expect, it, vi } from 'vitest';
import { scanDependencies } from '../src/scanners/dependencies/index.js';
import { extractMaven, parseDependencyList, parsePom, rootPoms } from '../src/scanners/dependencies/maven.js';
import { extractNpm, minVersion, packageNameFromPath, parseLockfile, parsePackageJson } from '../src/scanners/dependencies/npm.js';
import { compareVersions, fixedVersion, OsvClient, type FetchFn, type OsvVulnerability } from '../src/scanners/dependencies/osv.js';
import { cvss3BaseScore, scoreToSeverity, vulnSeverity } from '../src/scanners/dependencies/severity.js';

const LODASH_VULN: OsvVulnerability = {
  id: 'GHSA-35jh-r3h4-6jhm',
  summary: 'Command Injection in lodash',
  aliases: ['CVE-2021-23337'],
  database_specific: { severity: 'HIGH' },
  affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }],
};
const LOG4J_VULN: OsvVulnerability = {
  id: 'GHSA-jfh8-c2jp-5v3q',
  summary: 'Remote code injection in Log4j',
  aliases: ['CVE-2021-44228'],
  severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H' }],
  affected: [
    {
      package: { name: 'org.apache.logging.log4j:log4j-core', ecosystem: 'Maven' },
      ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '2.13.0' }, { fixed: '2.15.0' }, { introduced: '2.0-beta9' }, { fixed: '2.3.1' }] }],
    },
  ],
};

/** Faux serveur OSV : vulnérabilités indexées par « écosystème:nom@version ». */
function fakeOsv(index: Record<string, OsvVulnerability[]>): { client: OsvClient; fetch: ReturnType<typeof vi.fn> } {
  const byId = new Map(Object.values(index).flat().map((v) => [v.id, v]));
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/v1/querybatch')) {
      const body = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string; ecosystem: string }; version: string }> };
      const results = body.queries.map((q) => ({ vulns: (index[`${q.package.ecosystem}:${q.package.name}@${q.version}`] ?? []).map((v) => ({ id: v.id })) }));
      return new Response(JSON.stringify({ results }));
    }
    const id = decodeURIComponent(url.split('/v1/vulns/')[1] ?? '');
    const v = byId.get(id);
    return v ? new Response(JSON.stringify(v)) : new Response('{}', { status: 404 });
  });
  return { client: new OsvClient({ fetch: fetchFn as unknown as FetchFn, retries: 0 }), fetch: fetchFn };
}

describe('gravité des failles', () => {
  it('calcule le score CVSS v3.1 de référence', () => {
    expect(cvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H')).toBe(10);
    expect(cvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(9.8);
    expect(cvss3BaseScore('CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:N/A:N')).toBe(2.6);
    expect(cvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N')).toBe(0);
    expect(cvss3BaseScore('CVSS:4.0/AV:N')).toBeUndefined();
    expect(cvss3BaseScore('CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBeUndefined();
  });

  it('classe CVSS ≥ 9 en critique et privilégie la gravité GitHub', () => {
    expect([9, 7, 4, 3.9].map(scoreToSeverity)).toEqual(['critique', 'eleve', 'moyen', 'faible']);
    expect(vulnSeverity(LODASH_VULN)).toEqual({ severity: 'eleve', known: true });
    expect(vulnSeverity(LOG4J_VULN)).toEqual({ severity: 'critique', known: true });
    expect(vulnSeverity({ id: 'X' })).toEqual({ severity: 'moyen', known: false });
  });

  it('trouve la plus petite version corrigée supérieure', () => {
    expect(fixedVersion(LOG4J_VULN, { name: 'org.apache.logging.log4j:log4j-core', ecosystem: 'Maven', version: '2.14.1' })).toBe('2.15.0');
    expect(fixedVersion(LOG4J_VULN, { name: 'org.apache.logging.log4j:log4j-core', ecosystem: 'Maven', version: '2.2' })).toBe('2.3.1');
    expect(fixedVersion(LODASH_VULN, { name: 'autre', ecosystem: 'npm', version: '1.0.0' })).toBeUndefined();
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0-beta', '2.0.0')).toBeLessThan(0);
    expect(compareVersions('v1.0', '1.0.0')).toBe(0);
  });
});

describe('npm', () => {
  it('lit un package-lock v3 (transitives, scopes, liens ignorés)', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app', version: '1.0.0' },
        'node_modules/lodash': { version: '4.17.20' },
        'node_modules/@angular/core': { version: '17.0.0' },
        'node_modules/a/node_modules/b': { version: '2.0.0' },
        'node_modules/local': { link: true },
      },
    });
    expect(parseLockfile(lock, 'package-lock.json').map((p) => `${p.name}@${p.version}`)).toEqual([
      'lodash@4.17.20',
      '@angular/core@17.0.0',
      'b@2.0.0',
    ]);
    expect(packageNameFromPath('x')).toBeUndefined();
  });

  it('lit un package-lock v1', () => {
    const lock = JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.1.0' } } }, c: { version: 'github:x/y' } } });
    expect(parseLockfile(lock, 'l').map((p) => p.name)).toEqual(['a', 'b']);
  });

  it('se replie sur package.json avec des versions approximatives', () => {
    expect(['^1.2.3', '~2.0', '>=3', '1.0.0-rc.1', 'latest', 'github:a/b', '1.x'].map(minVersion)).toEqual([
      '1.2.3', '2.0.0', '3.0.0', '1.0.0-rc.1', undefined, undefined, undefined,
    ]);
    const pkg = JSON.stringify({ dependencies: { lodash: '^4.17.20' }, devDependencies: { x: 'latest' } });
    expect(parsePackageJson(pkg, 'package.json')).toEqual([{ name: 'lodash', version: '4.17.20', file: 'package.json' }]);
    const res = extractNpm([
      { path: 'web/package.json', content: pkg },
      { path: 'api/package.json', content: '{}' },
      { path: 'api/package-lock.json', content: JSON.stringify({ packages: { 'node_modules/y': { version: '1.0.0' } } }) },
      { path: 'cassé/package.json', content: '{' },
    ]);
    expect(res.approximate).toEqual(['web/package.json']);
    expect(res.packages.map((p) => p.name).sort()).toEqual(['lodash', 'y']);
  });
});

describe('Maven', () => {
  const POM = `<project>
  <version>1.0.0</version>
  <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.0</version></parent>
  <properties><log4j.version>2.14.1</log4j.version></properties>
  <dependencies>
    <dependency><groupId>org.apache.logging.log4j</groupId><artifactId>log4j-core</artifactId><version>\${log4j.version}</version></dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>com.acme</groupId><artifactId>module-a</artifactId><version>\${project.version}</version></dependency>
    <!-- <dependency><groupId>x</groupId><artifactId>y</artifactId><version>1.0</version></dependency> -->
    <dependency><groupId>z</groupId><artifactId>z</artifactId><version>\${inconnue}</version></dependency>
  </dependencies>
</project>`;

  it('lit un pom.xml (propriétés résolues, versions héritées ignorées, parent Spring Boot conservé)', () => {
    expect(parsePom(POM, 'pom.xml').map((p) => `${p.name}@${p.version}`)).toEqual([
      'org.springframework.boot:spring-boot-starter-parent@3.2.0',
      'org.apache.logging.log4j:log4j-core@2.14.1',
      'com.acme:module-a@1.0.0',
    ]);
  });

  it('lit la sortie de dependency:list', () => {
    const out = `
The following files have been resolved:
   org.springframework:spring-core:jar:6.1.1:compile -- module spring.core
   org.apache.logging.log4j:log4j-core:jar:2.14.1:compile
   org.apache.logging.log4j:log4j-core:jar:2.14.1:compile
   com.acme:natives:jar:linux-x86_64:1.2.0:runtime
   none
`;
    expect(parseDependencyList(out, 'pom.xml').map((p) => `${p.name}@${p.version}`)).toEqual([
      'org.springframework:spring-core@6.1.1',
      'org.apache.logging.log4j:log4j-core@2.14.1',
      'com.acme:natives@1.2.0',
    ]);
  });

  it('ne lance Maven que sur les pom racines et se replie en cas d’échec', async () => {
    expect(rootPoms(['pom.xml', 'module-a/pom.xml', 'tools/x/pom.xml'])).toEqual(['pom.xml']);
    expect(rootPoms(['api/pom.xml', 'api/core/pom.xml', 'batch/pom.xml'])).toEqual(['api/pom.xml', 'batch/pom.xml']);

    const runner = vi.fn(async (dir: string) => {
      if (dir === 'api') return '   org.x:y:jar:1.0.0:compile\n';
      throw new Error('mvn introuvable\ndétails');
    });
    const res = await extractMaven(
      [
        { path: 'api/pom.xml', content: POM },
        { path: 'batch/pom.xml', content: POM },
      ],
      runner,
    );
    expect(runner).toHaveBeenCalledTimes(2);
    expect(res.packages.filter((p) => p.file === 'api/pom.xml').map((p) => p.name)).toEqual(['org.x:y']);
    expect(res.approximate).toEqual(['batch/pom.xml']);
    expect(res.errors).toEqual(['batch/pom.xml : mvn introuvable']);
  });
});

describe('scanDependencies', () => {
  const files = [
    { path: 'package-lock.json', content: JSON.stringify({ packages: { 'node_modules/lodash': { version: '4.17.20' }, 'node_modules/sain': { version: '1.0.0' } } }) },
    { path: 'pom.xml', content: '<project><dependencies><dependency><groupId>org.apache.logging.log4j</groupId><artifactId>log4j-core</artifactId><version>2.14.1</version></dependency></dependencies></project>' },
  ];

  it('signale les dépendances vulnérables avec gravité, faille et version corrigée', async () => {
    const { client, fetch } = fakeOsv({
      'npm:lodash@4.17.20': [LODASH_VULN],
      'Maven:org.apache.logging.log4j:log4j-core@2.14.1': [LOG4J_VULN],
    });
    const res = await scanDependencies(files, { osv: client });
    expect(res.packagesChecked).toBe(3);
    const log4j = res.findings.find((f) => f.ruleId === 'SE-DEP-MAVEN-VULNERABLE');
    const lodash = res.findings.find((f) => f.ruleId === 'SE-DEP-NPM-VULNERABLE');
    expect(log4j).toMatchObject({ severity: 'critique', sensitive: true, file: 'pom.xml', title: 'Dépendance vulnérable org.apache.logging.log4j:log4j-core@2.14.1' });
    expect(log4j?.detail).toContain('CVE-2021-44228');
    expect(log4j?.recommendation).toContain('2.15.0');
    expect(lodash).toMatchObject({ severity: 'eleve', family: 'dependency' });
    // Maven lu sans exécution → contrôle signalé comme partiel
    expect(res.partialChecks.map((p) => p.check)).toEqual(['Dépendances Maven']);
    expect(fetch).toHaveBeenCalledTimes(3); // 1 querybatch + 2 détails
  });

  it('indique l’absence de version corrigée', async () => {
    const noFix: OsvVulnerability = { id: 'OSV-1', affected: [{ package: { name: 'sain', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }] }] };
    const { client } = fakeOsv({ 'npm:sain@1.0.0': [noFix] });
    const [f] = (await scanDependencies([files[0]!], { osv: client })).findings;
    expect(f?.recommendation).toContain('Aucune version corrigée');
    expect(f?.detail).toContain('gravité inconnue');
    expect(f?.sensitive).toBe(false);
  });

  it('transforme une panne d’OSV en contrôle partiel', async () => {
    const down = new OsvClient({ fetch: (async () => new Response('', { status: 503 })) as FetchFn, retries: 1 });
    const res = await scanDependencies([files[0]!], { osv: down });
    expect(res.findings).toEqual([]);
    expect(res.partialChecks[0]?.reason).toMatch(/OSV.dev injoignable.*HTTP 503/);
  });

  it('ne contacte pas OSV sans dépendances et découpe les gros lots', async () => {
    const { client, fetch } = fakeOsv({});
    expect((await scanDependencies([{ path: 'README.md', content: '' }], { osv: client })).packagesChecked).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    const small = new OsvClient({ fetch: fetch as unknown as FetchFn, batchSize: 1 });
    expect(await small.queryBatch([{ name: 'a', ecosystem: 'npm', version: '1' }, { name: 'b', ecosystem: 'npm', version: '1' }])).toEqual([[], []]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('paquets malveillants (veille du 01/12/2026)', () => {
  const MAL_NPM: OsvVulnerability = {
    id: 'MAL-2026-1234',
    summary: 'Malicious code in create-ai-agent-setup (npm)',
    affected: [{ package: { name: 'create-ai-agent-setup', ecosystem: 'npm' } }],
  };
  const MAL_GHSA: OsvVulnerability = {
    id: 'GHSA-g2r6-88f3-f5xq',
    summary: 'Malware in ynastore-baileys',
    database_specific: { severity: 'CRITICAL' },
    affected: [{ package: { name: 'ynastore-baileys', ecosystem: 'npm' } }],
  };
  const lock = (name: string) => [{ path: 'package-lock.json', content: JSON.stringify({ packages: { [`node_modules/${name}`]: { version: '1.0.0' } } }) }];

  it('classe un avis MAL- en critique même sans gravité renseignée, avec la consigne de compromission', async () => {
    const { client } = fakeOsv({ 'npm:create-ai-agent-setup@1.0.0': [MAL_NPM] });
    const res = await scanDependencies(lock('create-ai-agent-setup'), { osv: client });
    expect(res.findings).toHaveLength(1);
    const f = res.findings[0]!;
    expect(f).toMatchObject({ ruleId: 'SE-DEP-MALWARE', severity: 'critique', sensitive: true, family: 'dependency' });
    expect(f.recommendation).toContain('compromis');
    expect(f.recommendation).toContain('renouvelez les secrets');
    expect(f.package?.fixed).toBeUndefined();
  });

  it('reconnaît un avis GitHub « Malware in … »', async () => {
    const { client } = fakeOsv({ 'npm:ynastore-baileys@1.0.0': [MAL_GHSA] });
    const res = await scanDependencies(lock('ynastore-baileys'), { osv: client });
    expect(res.findings[0]?.ruleId).toBe('SE-DEP-MALWARE');
  });

  it('ne confond pas une faille ordinaire avec un malware', async () => {
    const { client } = fakeOsv({ 'npm:lodash@1.0.0': [LODASH_VULN] });
    const res = await scanDependencies(lock('lodash'), { osv: client });
    expect(res.findings[0]?.ruleId).toBe('SE-DEP-NPM-VULNERABLE');
  });
});

describe('Spring Boot hors support open source', () => {
  const pom = (version: string) => ({
    path: 'pom.xml',
    content: `<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>${version}</version></parent></project>`,
  });

  it.each(['2.7.18', '3.2.0', '3.5.7'])('signale Spring Boot %s', async (version) => {
    const { client } = fakeOsv({});
    const res = await scanDependencies([pom(version)], { osv: client });
    const f = res.findings.find((x) => x.ruleId === 'SE-DEP-MAVEN-SUPPORT-ENDED');
    expect(f).toMatchObject({ severity: 'moyen', sensitive: false, file: 'pom.xml' });
    expect(f?.title).toContain(version);
    expect(f?.package?.fixed).toBeUndefined();
  });

  it.each(['4.0.0', '4.1.2'])('ne signale pas Spring Boot %s', async (version) => {
    const { client } = fakeOsv({});
    const res = await scanDependencies([pom(version)], { osv: client });
    expect(res.findings.filter((x) => x.ruleId === 'SE-DEP-MAVEN-SUPPORT-ENDED')).toHaveLength(0);
  });

  it('ne produit qu’un résultat par fichier et version', async () => {
    const { client } = fakeOsv({});
    const res = await scanDependencies([pom('3.2.0')], { osv: client, mavenRunner: async () => 'org.springframework.boot:spring-boot:jar:3.2.0:compile\norg.springframework.boot:spring-boot:jar:3.2.0:compile\n' });
    expect(res.findings.filter((x) => x.ruleId === 'SE-DEP-MAVEN-SUPPORT-ENDED')).toHaveLength(1);
  });
});
