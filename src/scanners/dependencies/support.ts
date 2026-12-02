/**
 * Versions de frameworks qui ne reçoivent plus de correctifs de sécurité open source.
 *
 * Source : veille du 24/11/2026 — les lignes Spring Boot 2.7 à 3.5 ne reçoivent plus de
 * correctifs que par un support commercial ; les correctifs open source existent à partir
 * de la ligne 4.0. Sans correctif disponible, une nouvelle CVE restera ouverte sur ces projets.
 */
import { fingerprint, type Finding } from '../../findings.js';
import type { DeclaredPackage } from './npm.js';

/** Artefacts dont la version porte celle de Spring Boot. */
const SPRING_BOOT_ARTIFACTS = new Set(['org.springframework.boot:spring-boot', 'org.springframework.boot:spring-boot-starter-parent']);
const SPRING_BOOT_OSS_MIN_MAJOR = 4;

export function endOfSupportFindings(packages: DeclaredPackage[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const pkg of packages) {
    if (!SPRING_BOOT_ARTIFACTS.has(pkg.name)) continue;
    const major = Number.parseInt(pkg.version, 10);
    if (!Number.isFinite(major) || major >= SPRING_BOOT_OSS_MIN_MAJOR) continue;
    const key = `${pkg.file}:${pkg.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ruleId = 'SE-DEP-MAVEN-SUPPORT-ENDED';
    out.push({
      ruleId,
      family: 'dependency',
      severity: 'moyen',
      title: `Spring Boot ${pkg.version} hors support open source`,
      file: pkg.file,
      sensitive: false,
      recommendation:
        `Migrez vers Spring Boot ${SPRING_BOOT_OSS_MIN_MAJOR}.0 ou plus récent : les versions antérieures ne reçoivent plus de correctifs de sécurité gratuits, ` +
        'donc les prochaines failles resteront sans correctif.',
      detail: `Spring Boot ${pkg.version} : correctifs open source disponibles seulement à partir de la ligne ${SPRING_BOOT_OSS_MIN_MAJOR}.0`,
      fingerprint: fingerprint(ruleId, pkg.file, `${pkg.name}@${pkg.version}`),
      package: { ecosystem: 'Maven', name: pkg.name, version: pkg.version, vulnId: 'SUPPORT-ENDED' },
    });
  }
  return out;
}
