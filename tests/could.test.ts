/** Stories « Could » : PR .gitignore (US-24) et rapport HTML (US-29). */
import { describe, expect, it, vi } from 'vitest';
import type { Finding } from '../src/findings.js';
import { GITIGNORE_FIX_BRANCH, isGitIgnored, openFixPullRequests, planGitignoreFix, type FixApi } from '../src/github/fixes.js';
import { esc, renderHtml } from '../src/report/html.js';
import { buildReport } from '../src/report/markdown.js';
import { TempRepo } from './helpers.js';

const envFinding = (file: string, commit?: string): Finding => ({
  ruleId: 'SE-SECRET-ENV-FILE',
  family: 'secret',
  severity: 'eleve',
  title: 'Fichier .env versionné',
  file,
  commit,
  sensitive: true,
  recommendation: 'r',
  fingerprint: file + (commit ?? ''),
});

describe('PR .gitignore (US-24)', () => {
  it('ajoute les fichiers .env versionnés non ignorés, en conservant le .gitignore existant', async () => {
    const repo = await TempRepo.create();
    await repo.write('.gitignore', 'node_modules/\n.env.local');
    await repo.write('.env', 'X=1');
    await repo.write('api/.env.production', 'Y=2');
    await repo.write('.env.local', 'Z=3');
    const findings = [envFinding('.env'), envFinding('api/.env.production'), envFinding('.env.local'), envFinding('old/.env', 'abc')];
    const { change, files } = await planGitignoreFix(repo.dir, findings);
    expect(files).toEqual(['.env', 'api/.env.production']);
    expect(change?.content).toBe('node_modules/\n.env.local\n\n# Fichiers sensibles signalés par Secu-Echo\n/.env\n/api/.env.production\n');
    expect(await isGitIgnored(repo.dir, '.env.local')).toBe(true);
  });

  it('crée le .gitignore s’il manque et ne fait rien si tout est déjà ignoré', async () => {
    const repo = await TempRepo.create();
    expect((await planGitignoreFix(repo.dir, [envFinding('.env')], async () => false)).change?.content).toBe(
      '# Fichiers sensibles signalés par Secu-Echo\n/.env\n',
    );
    expect(await planGitignoreFix(repo.dir, [envFinding('.env')], async () => true)).toEqual({ files: [] });
  });

  it('ouvre la PR avec le rappel git rm --cached et la révocation, sans doublon', async () => {
    const repo = await TempRepo.create();
    const api: FixApi = {
      openPullRequestExists: vi.fn(async () => false),
      createFixPullRequest: vi.fn(async (branch: string) => `https://pr/${branch}`),
      resolveActionSha: vi.fn(),
    };
    const res = await openFixPullRequests(api, { root: repo.dir, findings: [envFinding('.env')], canEditWorkflows: true, runUrl: 'RUN', isIgnored: async () => false });
    expect(res.opened).toEqual([`https://pr/${GITIGNORE_FIX_BRANCH}`]);
    const body = vi.mocked(api.createFixPullRequest).mock.calls[0]![3];
    expect(body).toContain('git rm --cached .env');
    expect(body).toContain('Révoquez');
    vi.mocked(api.openPullRequestExists).mockResolvedValue(true);
    const again = await openFixPullRequests(api, { root: repo.dir, findings: [envFinding('.env')], canEditWorkflows: true, runUrl: 'RUN', isIgnored: async () => false });
    expect(again.skipped).toEqual([`.gitignore : PR ${GITIGNORE_FIX_BRANCH} déjà ouverte`]);
  });
});

describe('rapport HTML (US-29)', () => {
  const base = { repository: 'Prim-Spowa/demo', commit: 'abcdef1234567890', partialChecks: [], ignored: [], runUrl: 'https://github.com/x/actions/runs/1' };

  it('est autonome, contient la note, les problèmes, les ignorés et les contrôles partiels', () => {
    const html = renderHtml(
      buildReport({
        ...base,
        findings: [envFinding('.env')],
        ignored: [{ finding: envFinding('.env.test'), reason: 'base de test' }],
        partialChecks: [{ check: 'Historique git', reason: 'clone superficiel' }],
        configError: 'Configuration invalide',
      }),
    );
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('note C');
    expect(html).toContain('Fichier .env versionné');
    expect(html).toContain('base de test');
    expect(html).toContain('Contrôles partiels');
    expect(html).toContain('Configuration invalide');
    expect(html).not.toMatch(/<(script|link)\b/); // aucune ressource externe ni script
  });

  it('échappe tout contenu (pas d’injection HTML depuis un nom de fichier ou une justification)', () => {
    const html = renderHtml(buildReport({ ...base, findings: [envFinding('<img src=x onerror=alert(1)>.env')], ignored: [] }));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.env');
    expect(esc(`"'&`)).toBe('&quot;&#39;&amp;');
    expect(renderHtml(buildReport({ ...base, findings: [] }))).toContain('Aucun problème détecté');
  });
});
