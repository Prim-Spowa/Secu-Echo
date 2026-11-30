/**
 * Rapport d'analyse : Markdown (résumé de l'exécution + artefact) et JSON.
 * Aucune valeur de secret n'y figure : seuls le type, le fichier, la ligne et le commit.
 */
import {
  FAMILY_LABELS,
  SEVERITIES,
  SEVERITY_LABELS,
  sortFindings,
  type Finding,
  type PartialCheck,
} from '../findings.js';
import { computeGrade, countBySeverity, type Grade, type SeverityCounts } from './grade.js';

export interface Report {
  repository: string;
  commit: string;
  generatedAt: string;
  grade: Grade;
  counts: SeverityCounts;
  findings: Finding[];
  ignored: Array<{ finding: Finding; reason: string }>;
  partialChecks: PartialCheck[];
  configError?: string;
  /** Lien vers l'exécution GitHub Actions, si disponible. */
  runUrl?: string;
}

export function buildReport(input: Omit<Report, 'grade' | 'counts' | 'findings' | 'generatedAt'> & { findings: Finding[] }): Report {
  const findings = sortFindings(input.findings);
  return {
    ...input,
    findings,
    generatedAt: new Date().toISOString(),
    grade: computeGrade(findings),
    counts: countBySeverity(findings),
  };
}

const GRADE_EMOJI: Record<Grade, string> = { A: '🟢', B: '🟢', C: '🟡', D: '🟠', F: '🔴' };
const SEVERITY_EMOJI = { critique: '🔴', eleve: '🟠', moyen: '🟡', faible: '⚪' } as const;

/** Échappe le texte inséré dans une cellule de tableau Markdown. */
export function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function location(f: Finding): string {
  const loc = f.line ? `${f.file}:${f.line}` : f.file;
  return `\`${cell(loc)}\`${f.commit ? ` (commit \`${f.commit.slice(0, 7)}\`)` : ''}`;
}

export function renderMarkdown(r: Report): string {
  const out: string[] = [];
  out.push(`## ${GRADE_EMOJI[r.grade]} Secu-Echo — note ${r.grade}`);
  out.push('');
  out.push(`Dépôt \`${r.repository}\` · commit \`${r.commit.slice(0, 7)}\` · ${r.findings.length} problème(s) actif(s)`);
  out.push('');
  out.push('| Gravité | Nombre |');
  out.push('|---|---|');
  for (const s of SEVERITIES) out.push(`| ${SEVERITY_EMOJI[s]} ${SEVERITY_LABELS[s]} | ${r.counts[s]} |`);
  out.push('');

  if (r.configError) {
    out.push(`> ⚠️ ${cell(r.configError)} — la configuration par défaut a été utilisée.`);
    out.push('');
  }

  if (r.partialChecks.length > 0) {
    out.push('### Contrôles partiels');
    out.push('');
    for (const p of r.partialChecks) out.push(`- **${p.check}** : ${p.reason}`);
    out.push('');
  }

  if (r.findings.length === 0) {
    out.push('✅ Aucun problème détecté.');
  } else {
    out.push('### Problèmes détectés');
    out.push('');
    out.push('| Gravité | Famille | Problème | Emplacement | Recommandation |');
    out.push('|---|---|---|---|---|');
    for (const f of r.findings) {
      const title = f.detail ? `${f.title} — ${f.detail}` : f.title;
      out.push(
        `| ${SEVERITY_EMOJI[f.severity]} ${SEVERITY_LABELS[f.severity]} | ${FAMILY_LABELS[f.family]} | ${cell(title)} (\`${f.ruleId}\`) | ${location(f)} | ${cell(f.recommendation)} |`,
      );
    }
  }
  out.push('');

  if (r.ignored.length > 0) {
    out.push('<details><summary>Problèmes ignorés par la configuration (' + r.ignored.length + ')</summary>');
    out.push('');
    out.push('| Règle | Emplacement | Justification |');
    out.push('|---|---|---|');
    for (const { finding, reason } of r.ignored) out.push(`| \`${finding.ruleId}\` | ${location(finding)} | ${cell(reason)} |`);
    out.push('');
    out.push('</details>');
    out.push('');
  }
  out.push('<sub>Secu-Echo — les valeurs des secrets ne sont jamais affichées.</sub>');
  return out.join('\n');
}

export function renderJson(r: Report): string {
  return JSON.stringify(r, null, 2);
}
