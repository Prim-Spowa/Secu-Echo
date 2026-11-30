/**
 * Analyse statique du code (SAST) et des workflows GitHub Actions :
 * applique les règles des familles `sast` et `workflow` aux fichiers du dépôt.
 */
import { fingerprint, normalizeLine, type Finding } from '../findings.js';
import { scanFile, type FileInput, type RawMatch } from '../rules/engine.js';
import { isSensitive, type Rule } from '../rules/schema.js';

function toFinding(m: RawMatch): Finding {
  // Contexte d'empreinte : la ligne de code normalisée (non sensible) ou le contexte du détecteur.
  const context = m.context ?? normalizeLine(m.lineText ?? '');
  return {
    ruleId: m.rule.id,
    family: m.rule.family === 'workflow' ? 'workflow' : 'sast',
    severity: m.rule.severity,
    title: m.rule.title,
    file: m.file,
    line: m.line,
    sensitive: isSensitive(m.rule),
    recommendation: m.rule.recommendation,
    detail: m.rule.detector.type === 'action-pinning' ? m.context : undefined,
    fingerprint: fingerprint(m.rule.id, m.file, context),
  };
}

export function scanCode(rules: Rule[], files: FileInput[]): Finding[] {
  const codeRules = rules.filter((r) => r.family === 'sast' || r.family === 'workflow');
  return files.flatMap((f) => scanFile(codeRules, f).map(toFinding));
}
