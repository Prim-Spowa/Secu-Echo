/**
 * Gravité d'une faille OSV, dans cet ordre de priorité :
 *  1. `database_specific.severity` des avis GitHub (CRITICAL, HIGH, MODERATE, LOW) ;
 *  2. score de base CVSS v3 calculé depuis le vecteur :
 *     ≥ 9 critique, ≥ 7 élevé, ≥ 4 moyen, sinon faible ;
 *  3. à défaut : moyen (gravité inconnue).
 */
import type { Severity } from '../../findings.js';
import type { OsvVulnerability } from './osv.js';

const GHSA_SEVERITY: Record<string, Severity> = {
  CRITICAL: 'critique',
  HIGH: 'eleve',
  MODERATE: 'moyen',
  MEDIUM: 'moyen',
  LOW: 'faible',
};

/** Arrondi supérieur à une décimale, tel que défini par la spécification CVSS v3.1. */
function roundUp(x: number): number {
  const i = Math.round(x * 100000);
  return i % 10000 === 0 ? i / 100000 : (Math.floor(i / 10000) + 1) / 10;
}

/** Score de base CVSS v3.x à partir d'un vecteur, ou `undefined` si le vecteur est illisible. */
export function cvss3BaseScore(vector: string): number | undefined {
  if (!/^CVSS:3\.[01]\//.test(vector)) return undefined;
  const m = Object.fromEntries(vector.split('/').slice(1).map((p) => p.split(':') as [string, string]));
  const scopeChanged = m.S === 'C';
  const AV = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }[m.AV as string];
  const AC = { L: 0.77, H: 0.44 }[m.AC as string];
  const PR = (scopeChanged ? { N: 0.85, L: 0.68, H: 0.5 } : { N: 0.85, L: 0.62, H: 0.27 })[m.PR as string];
  const UI = { N: 0.85, R: 0.62 }[m.UI as string];
  const cia = { H: 0.56, L: 0.22, N: 0 };
  const C = cia[m.C as keyof typeof cia];
  const I = cia[m.I as keyof typeof cia];
  const A = cia[m.A as keyof typeof cia];
  if ([AV, AC, PR, UI, C, I, A].some((v) => v === undefined) || !['U', 'C'].includes(m.S as string)) return undefined;
  const iss = 1 - (1 - C!) * (1 - I!) * (1 - A!);
  const impact = scopeChanged ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15) : 6.42 * iss;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * AV! * AC! * PR! * UI!;
  return roundUp(Math.min((scopeChanged ? 1.08 : 1) * (impact + exploitability), 10));
}

export function scoreToSeverity(score: number): Severity {
  if (score >= 9) return 'critique';
  if (score >= 7) return 'eleve';
  if (score >= 4) return 'moyen';
  return 'faible';
}

export function vulnSeverity(v: OsvVulnerability): { severity: Severity; known: boolean } {
  const ghsa = v.database_specific?.severity;
  if (typeof ghsa === 'string' && GHSA_SEVERITY[ghsa.toUpperCase()]) {
    return { severity: GHSA_SEVERITY[ghsa.toUpperCase()]!, known: true };
  }
  for (const s of v.severity ?? []) {
    if (s.type === 'CVSS_V3') {
      const score = cvss3BaseScore(s.score);
      if (score !== undefined) return { severity: scoreToSeverity(score), known: true };
    }
  }
  return { severity: 'moyen', known: false };
}
