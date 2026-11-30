/**
 * Point d'entrée de l'action GitHub : lit les entrées, lance l'analyse,
 * publie le rapport, ouvre les issues et fixe le statut du check.
 */
import { DefaultArtifactClient } from '@actions/artifact';
import * as cache from '@actions/cache';
import * as core from '@actions/core';
import * as github from '@actions/github';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyze } from './analyze.js';
import { isAtLeast, SEVERITIES, type Severity } from './findings.js';
import { resolveHistoryRange, saveHistoryState } from './github/history-cache.js';
import { octokitFixApi, openFixPullRequests } from './github/fixes.js';
import { octokitIssuesApi, syncIssues, type OctokitLike } from './github/issues.js';
import { octokitSettingsApi, scanSettings } from './scanners/settings.js';
import { defaultMavenRunner } from './scanners/dependencies/maven.js';
import { renderHtml } from './report/html.js';
import { buildReport, renderJson, renderMarkdown } from './report/markdown.js';

/** Convertit l'entrée `fail-on` (avec ou sans accents) en gravité. */
export function parseFailOn(value: string): Severity {
  const v = value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  if ((SEVERITIES as readonly string[]).includes(v)) return v as Severity;
  throw new Error(`Entrée fail-on invalide : « ${value} » (attendu : ${SEVERITIES.join(', ')})`);
}

/**
 * Les issues ne sont ouvertes que lors d'un push sur la branche par défaut :
 * jamais sur une PR (bruit, et pas de droits d'écriture pour les PR de forks).
 */
export function shouldCreateIssues(eventName: string, ref: string, defaultBranch: string | undefined, enabled: boolean): boolean {
  return enabled && eventName === 'push' && !!defaultBranch && ref === `refs/heads/${defaultBranch}`;
}

/** Entrée booléenne tolérante (absente = valeur par défaut). */
function boolInput(name: string, def: boolean): boolean {
  const v = core.getInput(name).trim().toLowerCase();
  return v === '' ? def : v !== 'false';
}

type Requester = (route: string, params?: Record<string, unknown>) => Promise<{ status: number; data: unknown }>;

export async function run(): Promise<void> {
  try {
    const root = process.env.GITHUB_WORKSPACE ?? process.cwd();
    const failOn = parseFailOn(core.getInput('fail-on') || 'critique');
    const configPath = core.getInput('config-path') || '.secu-echo.yml';
    const { context } = github;
    const repository = `${context.repo.owner}/${context.repo.repo}`;
    const stateDir = path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), 'secu-echo-history');

    // Historique : complet au premier passage, puis incrémental.
    const historyRange = await resolveHistoryRange(root, stateDir, cache);
    core.info(historyRange === 'all' ? 'Analyse de tout l’historique git' : `Analyse des nouveaux commits (${historyRange})`);

    const resolveMaven = (core.getInput('resolve-maven') || 'true').trim().toLowerCase() !== 'false';
    const result = await analyze({
      root,
      configPath,
      historyRange,
      mavenRunner: resolveMaven ? defaultMavenRunner(root) : undefined,
    });
    // Filet de sécurité : GitHub masque ces valeurs si elles apparaissaient dans un journal.
    result.secretValues.forEach((v) => core.setSecret(v));

    if (result.historyCompleted) {
      try {
        await saveHistoryState(stateDir, context.sha, String(context.runId), cache);
      } catch (e) {
        core.warning(`Impossible d'enregistrer l'état de l'historique : ${(e as Error).message}`);
      }
    }

    const runUrl = `${context.serverUrl}/${repository}/actions/runs/${context.runId}`;
    const defaultBranch = (context.payload.repository as { default_branch?: string } | undefined)?.default_branch;
    const adminToken = core.getInput('admin-token');
    if (adminToken) core.setSecret(adminToken);
    const apiToken = adminToken || core.getInput('token');

    // Réglages du dépôt (lecture seule)
    if (boolInput('check-settings', true) && defaultBranch && apiToken) {
      try {
        const request = github.getOctokit(apiToken).request as unknown as Requester;
        const settings = await scanSettings(
          octokitSettingsApi(request as never, context.repo.owner, context.repo.repo),
          repository,
          defaultBranch,
          !!adminToken,
        );
        result.active.push(...settings.findings);
        result.partialChecks.push(...settings.partialChecks);
      } catch (e) {
        result.partialChecks.push({ check: 'Réglages du dépôt', family: 'settings', reason: `lecture impossible (${(e as Error).message}).` });
      }
    }
    const report = buildReport({
      repository,
      commit: context.sha,
      findings: result.active,
      ignored: result.ignored,
      partialChecks: result.partialChecks,
      configError: result.configError,
      runUrl,
    });
    const markdown = renderMarkdown(report);
    await core.summary.addRaw(markdown).write();
    // Copie dans le journal : lisible aussi depuis « gh run view --log » (aucune valeur de secret dans le rapport).
    core.startGroup(`Rapport Secu-Echo — note ${report.grade}`);
    core.info(markdown);
    core.endGroup();

    // Rapport téléchargeable
    const outDir = path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), 'secu-echo-report');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'report.md'), markdown);
    await writeFile(path.join(outDir, 'report.json'), renderJson(report));
    await writeFile(path.join(outDir, 'report.html'), renderHtml(report));
    try {
      await new DefaultArtifactClient().uploadArtifact(
        'secu-echo-report',
        ['report.md', 'report.json', 'report.html'].map((f) => path.join(outDir, f)),
        outDir,
      );
    } catch (e) {
      core.warning(`Rapport non téléversé : ${(e as Error).message}`);
    }

    const issuesEnabled = (core.getInput('create-issues') || 'true').trim().toLowerCase() !== 'false';
    if (shouldCreateIssues(context.eventName, context.ref, defaultBranch, issuesEnabled)) {
      try {
        const octokit = github.getOctokit(core.getInput('token')) as unknown as OctokitLike;
        const partialFamilies = new Set(report.partialChecks.flatMap((p) => (p.family ? [p.family] : [])));
        const res = await syncIssues(octokitIssuesApi(octokit, context.repo.owner, context.repo.repo), report.findings, runUrl, {
          ignored: report.ignored.map((i) => i.finding),
          partialFamilies,
        });
        core.info(
          `Issues : ${res.created.length} créée(s), ${res.alreadyOpen} déjà ouverte(s), ${res.deferred} reportée(s), ${res.closed.length} fermée(s).`,
        );
      } catch (e) {
        core.warning(`Issues non créées (vérifiez « permissions: issues: write ») : ${(e as Error).message}`);
      }
    }

    // PR de correction : uniquement sur un push vers la branche par défaut, avec admin-token
    // (une PR ouverte avec le GITHUB_TOKEN ne déclencherait pas la CI, et il ne peut pas modifier les workflows).
    if (defaultBranch && shouldCreateIssues(context.eventName, context.ref, defaultBranch, boolInput('fix-prs', true)) && report.findings.length > 0) {
      const lines = ['', '### Corrections automatiques'];
      if (!adminToken) {
        lines.push('- ⏭️ Fournissez un jeton via l’entrée « admin-token » pour recevoir des PR de correction (workflows, dépendances).');
      } else {
        try {
          const request = github.getOctokit(adminToken).request as unknown as Requester;
          const fixes = await openFixPullRequests(octokitFixApi(request as never, context.repo.owner, context.repo.repo, defaultBranch), {
            root,
            findings: report.findings,
            canEditWorkflows: true,
            runUrl,
          });
          lines.push(...fixes.opened.map((u) => `- ✅ PR ouverte : ${u}`), ...fixes.skipped.map((m) => `- ⏭️ ${m}`));
        } catch (e) {
          lines.push(`- ⚠️ PR de correction non ouvertes : ${(e as Error).message}`);
        }
      }
      if (lines.length > 2) {
        await core.summary.addRaw(lines.join('\n')).write();
        core.info(lines.join('\n'));
      }
    }

    core.setOutput('grade', report.grade);
    core.setOutput('findings-count', String(report.findings.length));

    const blocking = report.findings.filter((f) => isAtLeast(f.severity, failOn));
    if (blocking.length > 0) {
      core.setFailed(`Secu-Echo : note ${report.grade}, ${blocking.length} problème(s) de gravité « ${failOn} » ou plus. Voir le rapport.`);
    } else {
      core.info(`Secu-Echo : note ${report.grade}, aucun problème bloquant.`);
    }
  } catch (e) {
    core.setFailed(`Secu-Echo a échoué : ${(e as Error).message}`);
  }
}
