/**
 * Contrôle des dépendances : npm et Maven, comparées aux failles connues d'OSV.dev.
 */
import { fingerprint, isAtLeast, type Finding, type PartialCheck } from '../../findings.js';
import type { FileInput } from '../../rules/engine.js';
import { extractMaven, type MavenRunner } from './maven.js';
import { extractNpm, type DeclaredPackage } from './npm.js';
import { fixedVersion, OsvClient, type OsvVulnerability, type PackageQuery } from './osv.js';
import { endOfSupportFindings } from './support.js';
import { vulnSeverity } from './severity.js';

export interface DependencyScanOptions {
  osv?: OsvClient;
  /** Exécution de Maven ; absent = lecture simple des pom.xml. */
  mavenRunner?: MavenRunner;
}

export interface DependencyScanResult {
  findings: Finding[];
  partialChecks: PartialCheck[];
  packagesChecked: number;
}

type Ecosystem = 'npm' | 'Maven';

/** Identifiant lisible d'une faille : CVE si elle existe, sinon l'identifiant OSV. */
function displayId(v: OsvVulnerability): string {
  const cve = v.aliases?.find((a) => a.startsWith('CVE-'));
  return cve && cve !== v.id ? `${v.id} (${cve})` : v.id;
}

/**
 * Avis de paquet malveillant : identifiants `MAL-…` (OpenSSF) ou avis GitHub dont le titre
 * annonce du code malveillant. OSV ne donne pas toujours de gravité pour ceux-là.
 */
export function isMalwareAdvisory(v: OsvVulnerability): boolean {
  if (v.id.startsWith('MAL-')) return true;
  if (v.database_specific && 'malicious-packages-origins' in v.database_specific) return true;
  return /^(malware|malicious (code|package))\b/i.test(v.summary ?? '');
}

function malwareFinding(pkg: DeclaredPackage, ecosystem: Ecosystem, v: OsvVulnerability): Finding {
  const ruleId = 'SE-DEP-MALWARE';
  return {
    ruleId,
    family: 'dependency',
    severity: 'critique',
    title: `Paquet malveillant ${pkg.name}@${pkg.version}`,
    file: pkg.file,
    sensitive: true,
    recommendation:
      `Supprimez ${pkg.name} et régénérez le fichier de verrouillage. Si ce paquet a été installé sur un poste ou en CI, ` +
      'considérez cette machine et ses secrets comme compromis : renouvelez les secrets et vidangez le cache CI.',
    detail: [displayId(v), v.summary, 'aucune version corrigée : le paquet lui-même est piégé'].filter(Boolean).join(' — '),
    fingerprint: fingerprint(ruleId, pkg.file, `${pkg.name}@${pkg.version}:${v.id}`),
    package: { ecosystem, name: pkg.name, version: pkg.version, vulnId: v.id },
  };
}

function toFinding(pkg: DeclaredPackage, ecosystem: Ecosystem, v: OsvVulnerability): Finding {
  if (isMalwareAdvisory(v)) return malwareFinding(pkg, ecosystem, v);
  const query: PackageQuery = { name: pkg.name, ecosystem, version: pkg.version };
  const { severity, known } = vulnSeverity(v);
  const fixed = fixedVersion(v, query);
  const ruleId = ecosystem === 'npm' ? 'SE-DEP-NPM-VULNERABLE' : 'SE-DEP-MAVEN-VULNERABLE';
  const parts = [displayId(v)];
  if (v.summary) parts.push(v.summary);
  parts.push(fixed ? `corrigé en ${fixed}` : 'aucune version corrigée connue');
  if (!known) parts.push('gravité inconnue');
  return {
    ruleId,
    family: 'dependency',
    severity,
    title: `Dépendance vulnérable ${pkg.name}@${pkg.version}`,
    file: pkg.file,
    // Une faille connue grave est « exploitable » : pas de détail dans une issue publique.
    sensitive: isAtLeast(severity, 'eleve'),
    recommendation: fixed
      ? `Mettez à jour ${pkg.name} vers la version ${fixed} ou plus récente.`
      : `Aucune version corrigée n'est connue : remplacez ${pkg.name} ou limitez son exposition, et suivez l'avis ${v.id}.`,
    detail: parts.join(' — '),
    fingerprint: fingerprint(ruleId, pkg.file, `${pkg.name}@${pkg.version}:${v.id}`),
    package: { ecosystem, name: pkg.name, version: pkg.version, vulnId: v.id, fixed },
  };
}

export async function scanDependencies(files: FileInput[], opts: DependencyScanOptions = {}): Promise<DependencyScanResult> {
  const osv = opts.osv ?? new OsvClient();
  const npm = extractNpm(files);
  const maven = await extractMaven(files, opts.mavenRunner);
  const partialChecks: PartialCheck[] = [];

  if (npm.approximate.length > 0) {
    partialChecks.push({
      check: 'Dépendances npm',
      family: 'dependency',
      reason: `pas de package-lock.json pour ${npm.approximate.join(', ')} : versions approximatives (borne basse des plages), dépendances transitives non vérifiées.`,
    });
  }
  if (maven.approximate.length > 0) {
    const why = maven.errors.length > 0 ? ` (Maven a échoué : ${maven.errors.join(' ; ')})` : '';
    partialChecks.push({
      check: 'Dépendances Maven',
      family: 'dependency',
      reason: `versions lues directement dans ${maven.approximate.join(', ')}${why} : versions héritées du parent et dépendances transitives non vérifiées.`,
    });
  }

  // Une requête par couple paquet/version unique
  const entries: Array<{ pkg: DeclaredPackage; ecosystem: Ecosystem }> = [];
  const seen = new Set<string>();
  for (const [list, ecosystem] of [[npm.packages, 'npm'], [maven.packages, 'Maven']] as const) {
    for (const pkg of list) {
      const key = `${ecosystem}:${pkg.file}:${pkg.name}@${pkg.version}`;
      if (!seen.has(key)) {
        seen.add(key);
        entries.push({ pkg, ecosystem });
      }
    }
  }
  if (entries.length === 0) return { findings: [], partialChecks, packagesChecked: 0 };

  try {
    const ids = await osv.queryBatch(entries.map((e) => ({ name: e.pkg.name, ecosystem: e.ecosystem, version: e.pkg.version })));
    const details = await osv.vulnerabilities(ids.flat());
    const findings: Finding[] = [];
    entries.forEach((e, i) => {
      for (const id of ids[i] ?? []) {
        const v = details.get(id);
        if (v) findings.push(toFinding(e.pkg, e.ecosystem, v));
      }
    });
    findings.push(...endOfSupportFindings(maven.packages));
    return { findings, partialChecks, packagesChecked: entries.length };
  } catch (e) {
    partialChecks.push({ check: 'Dépendances', family: 'dependency', reason: `${(e as Error).message} — contrôle non effectué.` });
    return { findings: [], partialChecks, packagesChecked: 0 };
  }
}
