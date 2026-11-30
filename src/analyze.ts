/**
 * Cœur de l'analyse, indépendant de GitHub Actions (donc testable localement) :
 * configuration → scanners → filtrage. Chaque scanner qui échoue devient un
 * « contrôle partiel » au lieu de faire tomber toute l'analyse.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { applyConfig, buildExcluder, loadConfig } from './config.js';
import { dedupe, type Finding, type PartialCheck } from './findings.js';
import { loadRules } from './rules/loader.js';
import type { Rule } from './rules/schema.js';
import { scanCode } from './scanners/code.js';
import { scanDependencies } from './scanners/dependencies/index.js';
import type { MavenRunner } from './scanners/dependencies/maven.js';
import type { OsvClient } from './scanners/dependencies/osv.js';
import { listFiles, readFiles } from './scanners/files.js';
import { scanHistory } from './scanners/history.js';
import { scanSecrets } from './scanners/secrets.js';

const execFileAsync = promisify(execFile);

export interface AnalyzeOptions {
  root: string;
  configPath?: string;
  rules?: Rule[];
  /** Plage d'historique à analyser ; `undefined` = pas d'analyse d'historique. */
  historyRange?: 'all' | string;
  /** Contrôle des dépendances (par défaut : activé). */
  dependencies?: boolean;
  osv?: OsvClient;
  /** Exécution de Maven ; absent = lecture simple des pom.xml. */
  mavenRunner?: MavenRunner;
}

export interface AnalyzeResult {
  active: Finding[];
  ignored: Array<{ finding: Finding; reason: string }>;
  partialChecks: PartialCheck[];
  configError?: string;
  /** Valeurs de secrets détectées — UNIQUEMENT pour masquer les journaux. */
  secretValues: Set<string>;
  /** Vrai si l'analyse de l'historique s'est terminée sans erreur. */
  historyCompleted: boolean;
}

/** Le dépôt est-il un clone superficiel (historique tronqué) ? */
export async function isShallow(root: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root });
    return stdout.trim() === 'true';
  } catch {
    return false;
  }
}

export async function analyze(opts: AnalyzeOptions): Promise<AnalyzeResult> {
  const { config, error: configError } = await loadConfig(opts.root, opts.configPath);
  const rules = opts.rules ?? (await loadRules());
  const isExcluded = buildExcluder(config);
  const partialChecks: PartialCheck[] = [];
  const findings: Finding[] = [];

  const files = await readFiles(opts.root, await listFiles(opts.root, isExcluded));

  // 1. Secrets dans l'arbre actuel
  const tree = scanSecrets(rules, files);
  findings.push(...tree.findings);
  const secretValues = new Set(tree.values);

  // 2. Secrets dans l'historique git
  let historyCompleted = false;
  if (opts.historyRange) {
    if (await isShallow(opts.root)) {
      partialChecks.push({
        check: 'Historique git',
        family: 'secret',
        reason: 'clone superficiel : ajoutez « fetch-depth: 0 » à actions/checkout pour analyser tout l’historique.',
      });
    }
    try {
      const knownFiles = new Set(tree.findings.filter((f) => !f.line).map((f) => `${f.ruleId}:${f.file}`));
      const history = await scanHistory(opts.root, rules, {
        range: opts.historyRange,
        isExcluded,
        knownValues: tree.values,
        knownFiles,
      });
      findings.push(...history.findings);
      history.values.forEach((v) => secretValues.add(v));
      historyCompleted = true;
    } catch (e) {
      partialChecks.push({ check: 'Historique git', family: 'secret', reason: `analyse impossible (${(e as Error).message}).` });
    }
  }

  // 3. Dépendances (npm, Maven) comparées à OSV.dev
  if (opts.dependencies !== false) {
    const deps = await scanDependencies(files, { osv: opts.osv, mavenRunner: opts.mavenRunner });
    findings.push(...deps.findings);
    partialChecks.push(...deps.partialChecks);
  }

  // 4. Code (SAST) et workflows
  findings.push(...scanCode(rules, files));

  const { active, ignored } = applyConfig(dedupe(findings), config);
  return { active, ignored, partialChecks, configError, secretValues, historyCompleted };
}
