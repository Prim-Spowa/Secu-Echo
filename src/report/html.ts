/**
 * Rapport HTML autonome (US-29) : un seul fichier, sans ressource externe,
 * lisible hors ligne, à partager ou archiver. Tout le contenu est échappé.
 * Comme les autres formats, il ne contient jamais la valeur d'un secret.
 */
import { FAMILY_LABELS, SEVERITIES, SEVERITY_LABELS, type Finding } from '../findings.js';
import type { Report } from './markdown.js';

/** Échappement HTML (texte et attributs). */
export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const GRADE_COLOR: Record<Report['grade'], string> = { A: '#1a7f37', B: '#4c9a2a', C: '#bf8700', D: '#d4630b', F: '#cf222e' };
const SEVERITY_COLOR = { critique: '#cf222e', eleve: '#d4630b', moyen: '#bf8700', faible: '#6e7781' } as const;

function location(f: Finding): string {
  const loc = f.line ? `${f.file}:${f.line}` : f.file;
  return `<code>${esc(loc)}</code>${f.commit ? ` <span class="muted">commit <code>${esc(f.commit.slice(0, 7))}</code></span>` : ''}`;
}

function findingRow(f: Finding): string {
  const title = f.detail ? `${f.title} — ${f.detail}` : f.title;
  return `<tr>
  <td><span class="badge" style="background:${SEVERITY_COLOR[f.severity]}">${esc(SEVERITY_LABELS[f.severity])}</span></td>
  <td>${esc(FAMILY_LABELS[f.family])}</td>
  <td>${esc(title)}<div class="muted"><code>${esc(f.ruleId)}</code></div></td>
  <td>${location(f)}</td>
  <td>${esc(f.recommendation)}</td>
</tr>`;
}

export function renderHtml(r: Report): string {
  const counts = SEVERITIES.map(
    (s) => `<div class="count"><span class="dot" style="background:${SEVERITY_COLOR[s]}"></span>${esc(SEVERITY_LABELS[s])}<strong>${r.counts[s]}</strong></div>`,
  ).join('');
  const partial = r.partialChecks.length
    ? `<section><h2>Contrôles partiels</h2><ul>${r.partialChecks.map((p) => `<li><strong>${esc(p.check)}</strong> : ${esc(p.reason)}</li>`).join('')}</ul></section>`
    : '';
  const configError = r.configError ? `<p class="warn">⚠️ ${esc(r.configError)} — la configuration par défaut a été utilisée.</p>` : '';
  const findings = r.findings.length
    ? `<table><thead><tr><th>Gravité</th><th>Famille</th><th>Problème</th><th>Emplacement</th><th>Recommandation</th></tr></thead><tbody>${r.findings.map(findingRow).join('')}</tbody></table>`
    : '<p class="ok">✅ Aucun problème détecté.</p>';
  const ignored = r.ignored.length
    ? `<details><summary>Problèmes ignorés par la configuration (${r.ignored.length})</summary><table><thead><tr><th>Règle</th><th>Emplacement</th><th>Justification</th></tr></thead><tbody>${r.ignored
        .map(({ finding, reason }) => `<tr><td><code>${esc(finding.ruleId)}</code></td><td>${location(finding)}</td><td>${esc(reason)}</td></tr>`)
        .join('')}</tbody></table></details>`
    : '';
  const run = r.runUrl ? ` · <a href="${esc(r.runUrl)}">exécution GitHub Actions</a>` : '';

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Secu-Echo — ${esc(r.repository)} — note ${r.grade}</title>
<style>
  body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;color:#1f2328;background:#f6f8fa}
  main{max-width:1100px;margin:0 auto;padding:32px 20px}
  header{display:flex;gap:24px;align-items:center;flex-wrap:wrap;background:#fff;border:1px solid #d0d7de;border-radius:12px;padding:20px 24px}
  .grade{font-size:56px;font-weight:700;color:#fff;width:96px;height:96px;border-radius:16px;display:grid;place-items:center}
  h1{margin:0 0 4px;font-size:22px} h2{font-size:17px;margin:28px 0 10px}
  .counts{display:flex;gap:16px;flex-wrap:wrap;margin-top:10px}
  .count{display:flex;align-items:center;gap:6px} .count strong{margin-left:2px}
  .dot{width:10px;height:10px;border-radius:50%;display:inline-block}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #d0d7de;border-radius:8px;overflow:hidden;margin-top:8px}
  th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid #d8dee4;font-size:14px}
  th{background:#f6f8fa;font-weight:600}
  .badge{color:#fff;border-radius:999px;padding:2px 8px;font-size:12px;font-weight:600;white-space:nowrap}
  .muted{color:#656d76;font-size:12px} code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:#eff1f3;padding:1px 4px;border-radius:4px}
  .warn{background:#fff8c5;border:1px solid #d4a72c;border-radius:8px;padding:10px 14px} .ok{font-size:16px}
  details{margin-top:24px} summary{cursor:pointer;font-weight:600}
  footer{margin-top:32px;color:#656d76;font-size:12px}
  @media print{body{background:#fff}header,table{border-color:#999}}
</style>
</head>
<body>
<main>
<header>
  <div class="grade" style="background:${GRADE_COLOR[r.grade]}" aria-label="Note ${r.grade}">${r.grade}</div>
  <div>
    <h1>Secu-Echo — ${esc(r.repository)}</h1>
    <div class="muted">Commit <code>${esc(r.commit.slice(0, 7))}</code> · ${esc(new Date(r.generatedAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }))}${run}</div>
    <div class="counts">${counts}</div>
  </div>
</header>
${configError}
${partial}
<section><h2>Problèmes détectés (${r.findings.length})</h2>${findings}</section>
${ignored}
<footer>Rapport généré par Secu-Echo. Les valeurs des secrets ne sont jamais affichées.</footer>
</main>
</body>
</html>
`;
}
