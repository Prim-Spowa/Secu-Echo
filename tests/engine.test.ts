/** Détecteurs de workflows et SAST (US-11 à US-14) : lignes exactes et cas limites. */
import { describe, expect, it } from 'vitest';
import { isPinned, MAX_LINE_LENGTH, ruleAppliesTo, scanFile } from '../src/rules/engine.js';
import { loadRules } from '../src/rules/loader.js';
import { scanCode } from '../src/scanners/code.js';

const rules = await loadRules();
const byId = (id: string) => rules.find((r) => r.id === id)!;

const WORKFLOW = `name: CI
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    permissions: write-all
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@0123456789abcdef0123456789abcdef01234567 # v4
      - uses: docker://alpine:3.20
  reuse:
    uses: org/repo/.github/workflows/x.yml@main
`;

describe('workflows', () => {
  it('rapporte la ligne exacte de chaque problème', () => {
    const findings = scanCode(rules, [{ path: '.github/workflows/ci.yml', content: WORKFLOW }]);
    const lines = findings.map((f) => [f.ruleId, f.line, f.detail]).sort();
    expect(lines).toEqual([
      ['SE-WF-ACTION-NOT-PINNED', 10, 'docker://alpine:3.20'],
      ['SE-WF-ACTION-NOT-PINNED', 12, 'org/repo/.github/workflows/x.yml@main'],
      ['SE-WF-ACTION-NOT-PINNED', 8, 'actions/checkout@v4'],
      ['SE-WF-PERMISSIONS-MISSING', 11, undefined],
      ['SE-WF-PERMISSIONS-WRITE-ALL', 6, undefined],
    ]);
    expect(findings.every((f) => f.family === 'workflow' && !f.sensitive)).toBe(true);
  });

  it('ignore les fichiers hors .github/workflows et les YAML invalides', () => {
    expect(scanCode(rules, [{ path: 'docs/ci.yml', content: WORKFLOW }])).toEqual([]);
    expect(scanCode(rules, [{ path: '.github/workflows/x.yml', content: 'jobs: [\n' }])).toEqual([]);
    expect(scanCode(rules, [{ path: '.github/workflows/x.yml', content: '- liste\n' }])).toEqual([]);
  });

  it('reconnaît les références immuables', () => {
    expect(isPinned('./local')).toBe(true);
    expect(isPinned(`docker://alpine@sha256:${'a'.repeat(64)}`)).toBe(true);
    expect(isPinned('owner/action')).toBe(false);
    expect(isPinned('owner/action@abc123')).toBe(false);
  });
});

describe('SAST', () => {
  it('exclut les fichiers de test et respecte les extensions', () => {
    const xss = byId('SE-SAST-TS-XSS-BYPASS');
    expect(ruleAppliesTo(xss, 'src/app/app.component.ts')).toBe(true);
    expect(ruleAppliesTo(xss, 'src/app/app.component.spec.ts')).toBe(false);
    expect(ruleAppliesTo(xss, 'src/app/app.component.java')).toBe(false);
    expect(ruleAppliesTo(byId('SE-SAST-JAVA-SQL-INJECTION'), 'src/test/java/UserRepoTest.java')).toBe(false);
  });

  it('détecte une injection SQL Java avec fichier, ligne et une empreinte stable', () => {
    const code = 'class R {\n  List<User> find(String id) {\n    String sql = "SELECT * FROM users WHERE id = " + id;\n  }\n}\n';
    const [f] = scanCode(rules, [{ path: 'src/main/java/R.java', content: code }]);
    expect(f).toMatchObject({ ruleId: 'SE-SAST-JAVA-SQL-INJECTION', line: 3, severity: 'eleve', sensitive: true });
    const [moved] = scanCode(rules, [{ path: 'src/main/java/R.java', content: `// en-tête\n${code}` }]);
    expect(moved?.fingerprint).toBe(f?.fingerprint);
  });

  it('ignore les lignes minifiées trop longues', () => {
    const line = `${'x'.repeat(MAX_LINE_LENGTH)} eval(a)`;
    expect(scanFile([byId('SE-SAST-TS-EVAL')], { path: 'a.js', content: line })).toEqual([]);
  });
});

describe('workflows dangereux (US-15)', () => {
  it('rapporte la ligne exacte de l’expression injectée et du checkout de la PR', () => {
    const wf = [
      'on:',
      '  pull_request_target:',
      'jobs:',
      '  t:',
      '    runs-on: ubuntu-latest',
      '    permissions:',
      '      contents: read',
      '    steps:',
      '      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567',
      '        with:',
      '          ref: ${{ github.event.pull_request.head.sha }}',
      '      - run: |',
      '          echo début',
      '          echo "${{ github.event.pull_request.title }}"',
    ].join('\n');
    const findings = scanCode(rules, [{ path: '.github/workflows/pr.yml', content: wf }]);
    const byRule = Object.fromEntries(findings.map((f) => [f.ruleId, f]));
    expect(byRule['SE-WF-PR-TARGET-CHECKOUT']).toMatchObject({ line: 11, severity: 'critique', sensitive: true });
    expect(byRule['SE-WF-EXPRESSION-INJECTION']).toMatchObject({ line: 14, severity: 'eleve' });
  });
});
