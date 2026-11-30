/**
 * Schéma d'une règle de détection déclarative (fichiers `rules/**\/*.yml`).
 * Ajouter une règle = ajouter un fichier YAML, sans toucher au moteur.
 */
import { z } from 'zod';
import { SEVERITIES } from '../findings.js';

/** Cas de test : soit un contenu (fichier par défaut `exemple.txt`), soit un couple fichier + contenu. */
const TestCase = z.union([
  z.string(),
  z.object({ file: z.string().min(1), content: z.string().default('') }),
]);

const RegexDetector = z.object({
  type: z.literal('regex'),
  /** Expression régulière appliquée ligne par ligne. */
  pattern: z.string().min(1),
  /** Drapeaux supplémentaires (seul `i` est utile ; `g` est ajouté automatiquement). */
  flags: z.string().regex(/^[imsu]*$/).default(''),
  /** Si le texte capturé contient l'une de ces chaînes, ce n'est pas un problème (exemples documentés…). */
  allow: z.array(z.string()).default([]),
  /** Si la ligne entière correspond à l'un de ces motifs, elle est ignorée. */
  allowLine: z.array(z.string()).default([]),
});

const FilenameDetector = z.object({
  type: z.literal('filename'),
  /** Motifs glob des fichiers interdits. */
  patterns: z.array(z.string().min(1)).min(1),
  /** Motifs glob autorisés malgré tout (ex. `.env.example`). */
  allow: z.array(z.string()).default([]),
});

const WorkflowPermissionsDetector = z.object({
  type: z.literal('workflow-permissions'),
  /** `write-all` : permissions maximales ; `missing` : aucune déclaration. */
  mode: z.enum(['write-all', 'missing']),
});

const ActionPinningDetector = z.object({
  type: z.literal('action-pinning'),
});

/** `pull_request_target` combiné à un checkout du code de la PR. */
const PrTargetDetector = z.object({
  type: z.literal('workflow-pr-target'),
});

/** Expression non fiable (`${{ github.event.… }}`) injectée dans un script. */
const ExpressionInjectionDetector = z.object({
  type: z.literal('workflow-expression-injection'),
});

export const DetectorSchema = z.discriminatedUnion('type', [
  RegexDetector,
  FilenameDetector,
  WorkflowPermissionsDetector,
  ActionPinningDetector,
  PrTargetDetector,
  ExpressionInjectionDetector,
]);

export const RuleSchema = z
  .object({
    id: z.string().regex(/^SE-[A-Z0-9-]+$/, "l'identifiant doit commencer par SE- (majuscules, chiffres, tirets)"),
    family: z.enum(['secret', 'sast', 'workflow']),
    severity: z.enum(SEVERITIES),
    title: z.string().min(1),
    /** Fichiers concernés (glob). */
    files: z.array(z.string().min(1)).default(['**/*']),
    /** Fichiers exclus pour cette règle (glob), ex. tests unitaires. */
    excludeFiles: z.array(z.string()).default([]),
    /** Par défaut : sensible pour les secrets, non sensible sinon. */
    sensitive: z.boolean().optional(),
    detector: DetectorSchema,
    recommendation: z.string().min(1),
    tests: z.object({
      positive: z.array(TestCase).min(1, 'au moins un cas de test positif est obligatoire'),
      negative: z.array(TestCase).min(1, 'au moins un cas de test négatif est obligatoire'),
    }),
  })
  .strict();

export type Rule = z.infer<typeof RuleSchema>;
export type Detector = z.infer<typeof DetectorSchema>;
export type RuleTestCase = z.infer<typeof TestCase>;

/** Une règle est sensible si elle le déclare, ou par défaut si c'est un secret. */
export function isSensitive(rule: Rule): boolean {
  return rule.sensitive ?? rule.family === 'secret';
}
