# Changelog

## v1.0.0 — 30/11/2026

Première version stable de **Secu-Echo**, la GitHub Action qui contrôle la sécurité d'un dépôt à chaque push et pull request.

### Contrôles
- **Secrets** (27 règles au total) : clés AWS, GitHub, Google, Stripe, Slack, clés privées, JWT, URL de base de données, mots de passe Spring, `.env` versionnés. Le code actuel **et tout l'historique git** sont analysés (analyse incrémentale ensuite).
- **Dépendances** npm et Maven vulnérables (base OSV.dev).
- **Code** TypeScript/JavaScript et Java : XSS, injections, TLS désactivé, hachage faible, CSRF.
- **Workflows** GitHub Actions : permissions, actions non épinglées, `pull_request_target`, injection d'expressions.
- **Réglages du dépôt** : protection de branche, Dependabot, secret scanning, push protection.

### Résultats
- Note de A à F, check en échec en cas de problème critique.
- Rapport Markdown, JSON et HTML.
- Issues dédoublonnées, regroupées par dépendance et fermées automatiquement. Les issues de problèmes sensibles ne donnent aucun détail.
- PR de correction automatique (workflows, dépendances directes, `.gitignore`) avec le jeton optionnel `admin-token`.

**La valeur d'un secret n'est jamais affichée**, ni dans les journaux, ni dans les rapports, ni dans les issues.

### Installation
```yaml
- uses: Prim-Spowa/Secu-Echo@<SHA du tag v1.0.0> # v1.0.0
```
Ou, pour équiper tous vos dépôts : `npx github:Prim-Spowa/Secu-Echo setup --version v1.0.0`. Voir le [README](https://github.com/Prim-Spowa/Secu-Echo#readme).
