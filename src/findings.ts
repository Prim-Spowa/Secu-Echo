/**
 * Modèle commun des problèmes détectés par Secu-Echo.
 *
 * Règle de sécurité fondamentale : un `Finding` ne contient JAMAIS la valeur
 * d'un secret. Les scanners ne transmettent que l'emplacement (fichier, ligne,
 * commit) ; le masquage est donc garanti par construction.
 */
import { createHash } from 'node:crypto';

/** Niveaux de gravité, du plus grave au moins grave. */
export const SEVERITIES = ['critique', 'eleve', 'moyen', 'faible'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Libellés affichés (avec accents). */
export const SEVERITY_LABELS: Record<Severity, string> = {
  critique: 'Critique',
  eleve: 'Élevé',
  moyen: 'Moyen',
  faible: 'Faible',
};

/** Familles de contrôles. */
export type Family = 'secret' | 'dependency' | 'sast' | 'workflow' | 'settings';

export const FAMILY_LABELS: Record<Family, string> = {
  secret: 'Secrets',
  dependency: 'Dépendances',
  sast: 'Code (SAST)',
  workflow: 'Workflows GitHub Actions',
  settings: 'Réglages du dépôt',
};

export interface Finding {
  /** Identifiant de la règle, ex. SE-SECRET-AWS-ACCESS-KEY. */
  ruleId: string;
  family: Family;
  severity: Severity;
  title: string;
  /** Chemin relatif à la racine du dépôt. */
  file: string;
  /** Ligne (1-indexée) ; absente pour les problèmes qui portent sur un fichier entier. */
  line?: number;
  /** Commit où le problème est apparu (historique git). */
  commit?: string;
  /** Problème sensible : jamais détaillé dans une issue publique. */
  sensitive: boolean;
  recommendation: string;
  /** Détail complémentaire non sensible (ex. paquet et version). */
  detail?: string;
  /** Empreinte stable, indépendante du numéro de ligne. */
  fingerprint: string;
  /** Dépendance concernée (famille `dependency`). */
  package?: { ecosystem: 'npm' | 'Maven'; name: string; version: string; vulnId: string; fixed?: string };
}

/** Index numérique d'une gravité : 0 = critique. */
export function severityRank(s: Severity): number {
  return SEVERITIES.indexOf(s);
}

/** Vrai si `s` est au moins aussi grave que `threshold`. */
export function isAtLeast(s: Severity, threshold: Severity): boolean {
  return severityRank(s) <= severityRank(threshold);
}

/** Tri : gravité décroissante, puis fichier, puis ligne. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
}

/**
 * Calcule une empreinte stable.
 * `context` NE DOIT PAS contenir la valeur d'un secret : on y met le commit
 * d'apparition, un nom de paquet, ou le contenu normalisé d'une ligne de code
 * non sensible.
 */
export function fingerprint(ruleId: string, file: string, context: string): string {
  return createHash('sha256').update(`${ruleId}\u0000${file}\u0000${context}`).digest('hex').slice(0, 16);
}

/** Normalise une ligne de code pour l'empreinte (espaces ignorés). */
export function normalizeLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

/** Supprime les doublons d'empreinte en gardant la première occurrence. */
export function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    if (seen.has(f.fingerprint)) return false;
    seen.add(f.fingerprint);
    return true;
  });
}

/** Contrôle qui n'a pas pu être mené entièrement (jeton manquant, API injoignable…). */
export interface PartialCheck {
  check: string;
  reason: string;
  /** Famille concernée : ses issues ne sont jamais fermées automatiquement tant que le contrôle est partiel. */
  family?: Family;
}
