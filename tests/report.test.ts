import { describe, expect, it } from 'vitest';
import type { Finding, Severity } from '../src/findings.js';
import { computeGrade } from '../src/report/grade.js';
import { buildReport, cell, renderJson, renderMarkdown } from '../src/report/markdown.js';
import { parseFailOn } from '../src/main.js';

const f = (severity: Severity, over: Partial<Finding> = {}): Finding => ({
  ruleId: 'SE-X',
  family: 'sast',
  severity,
  title: 'Titre',
  file: 'src/a.ts',
  line: 1,
  sensitive: false,
  recommendation: 'Faire ceci',
  fingerprint: Math.random().toString(),
  ...over,
});

describe('note A–F (US-17)', () => {
  it.each([
    [[], 'A'],
    [[f('faible')], 'A'],
    [[f('moyen'), f('faible')], 'B'],
    [[f('eleve')], 'C'],
    [[f('eleve'), f('eleve')], 'C'],
    [[f('eleve'), f('eleve'), f('eleve')], 'D'],
    [[f('critique'), f('faible')], 'F'],
  ] as Array<[Finding[], string]>)('%#', (findings, grade) => {
    expect(computeGrade(findings)).toBe(grade);
  });
});

describe('rapport Markdown', () => {
  const base = { repository: 'Prim-Spowa/demo', commit: 'abcdef1234567890', ignored: [], partialChecks: [] };

  it('affiche note, compteurs, problèmes triés, ignorés et contrôles partiels', () => {
    const report = buildReport({
      ...base,
      findings: [
        f('moyen', { family: 'workflow', file: '.github/workflows/ci.yml', line: 9, detail: 'actions/checkout@v4' }),
        f('critique', { family: 'secret', ruleId: 'SE-SECRET-AWS-ACCESS-KEY', title: 'Clé AWS', commit: '1234567890abcdef', sensitive: true }),
      ],
      ignored: [{ finding: f('faible'), reason: 'justifié | ok' }],
      partialChecks: [{ check: 'Historique git', reason: 'clone superficiel' }],
      configError: 'Configuration invalide',
    });
    const md = renderMarkdown(report);
    expect(report.grade).toBe('F');
    expect(md).toContain('note F');
    expect(md).toContain('| 🔴 Critique | 1 |');
    expect(md.indexOf('Clé AWS')).toBeLessThan(md.indexOf('actions/checkout@v4'));
    expect(md).toContain('(commit `1234567`)');
    expect(md).toContain('justifié \\| ok');
    expect(md).toContain('Contrôles partiels');
    expect(md).toContain('Configuration invalide');
    expect(JSON.parse(renderJson(report)).grade).toBe('F');
  });

  it('affiche un message clair sans problème', () => {
    const md = renderMarkdown(buildReport({ ...base, findings: [] }));
    expect(md).toContain('note A');
    expect(md).toContain('Aucun problème détecté');
    expect(cell('a|b\nc')).toBe('a\\|b c');
  });
});

describe('entrée fail-on (US-18)', () => {
  it('accepte les gravités avec ou sans accents', () => {
    expect(parseFailOn('critique')).toBe('critique');
    expect(parseFailOn(' Élevé ')).toBe('eleve');
    expect(() => parseFailOn('bloquant')).toThrow(/fail-on invalide/);
  });
});
