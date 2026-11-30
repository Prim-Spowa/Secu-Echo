/**
 * Note de sécurité de A à F (barème validé le 30/11/2026) :
 *   F : au moins 1 problème critique
 *   D : au moins 3 problèmes élevés
 *   C : 1 ou 2 problèmes élevés
 *   B : au moins 1 problème moyen, aucun élevé
 *   A : uniquement des problèmes faibles, ou aucun problème
 */
import { SEVERITIES, type Finding, type Severity } from '../findings.js';

export type Grade = 'A' | 'B' | 'C' | 'D' | 'F';

export type SeverityCounts = Record<Severity, number>;

export function countBySeverity(findings: Finding[]): SeverityCounts {
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as SeverityCounts;
  for (const f of findings) counts[f.severity]++;
  return counts;
}

export function computeGrade(findings: Finding[]): Grade {
  const c = countBySeverity(findings);
  if (c.critique > 0) return 'F';
  if (c.eleve >= 3) return 'D';
  if (c.eleve > 0) return 'C';
  if (c.moyen > 0) return 'B';
  return 'A';
}
