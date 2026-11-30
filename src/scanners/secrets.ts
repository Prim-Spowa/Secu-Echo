/**
 * Détection des secrets dans l'arbre de travail actuel.
 *
 * Les valeurs détectées sont renvoyées à part (`values`) pour masquer les
 * journaux et dédoublonner avec l'historique ; elles ne sont jamais copiées
 * dans un `Finding`.
 */
import { fingerprint, type Finding } from '../findings.js';
import { scanFile, type FileInput, type RawMatch } from '../rules/engine.js';
import { isSensitive, type Rule } from '../rules/schema.js';

export interface SecretScanResult {
  findings: Finding[];
  /** Valeurs détectées — usage interne uniquement (masquage, dédoublonnage). */
  values: Set<string>;
}

/** Transforme une correspondance de secret en `Finding` sans sa valeur. */
export function secretFinding(m: RawMatch, context: string, commit?: string): Finding {
  return {
    ruleId: m.rule.id,
    family: 'secret',
    severity: m.rule.severity,
    title: m.rule.title,
    file: m.file,
    line: m.line,
    commit,
    sensitive: isSensitive(m.rule),
    recommendation: m.rule.recommendation,
    fingerprint: fingerprint(m.rule.id, m.file, context),
  };
}

export function scanSecrets(rules: Rule[], files: FileInput[]): SecretScanResult {
  const secretRules = rules.filter((r) => r.family === 'secret');
  const findings: Finding[] = [];
  const values = new Set<string>();
  for (const file of files) {
    // Rang de la correspondance par règle dans le fichier : rend l'empreinte
    // indépendante du numéro de ligne sans jamais utiliser la valeur.
    const ordinal = new Map<string, number>();
    for (const m of scanFile(secretRules, file)) {
      const n = (ordinal.get(m.rule.id) ?? 0) + 1;
      ordinal.set(m.rule.id, n);
      if (m.value) values.add(m.value);
      findings.push(secretFinding(m, `tree:${n}`));
    }
  }
  return { findings, values };
}
