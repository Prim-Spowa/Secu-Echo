# Changelog

## Non publié — 02/12/2026

Couverture des risques de la veille « Sécurité informatique » du 01/12/2026.

### Nouveautés
- **Paquets malveillants** (`SE-DEP-MALWARE`) : un avis `MAL-…` ou « Malware in … » est toujours **critique**, même quand OSV ne donne pas de gravité. La recommandation demande de supprimer le paquet, de considérer la machine et ses secrets comme compromis, de renouveler les secrets et de vider le cache CI. Aucune PR de correction automatique : il n'existe pas de version à installer.
- **Spring Boot hors support** (`SE-DEP-MAVEN-SUPPORT-ENDED`, moyen) : les versions antérieures à 4.0 ne reçoivent plus de correctifs open source. Le parent `spring-boot-starter-parent` d'un `pom.xml` est désormais lu.
- **`npm install` en CI** (`SE-WF-NPM-INSTALL`, moyen) : recommande `npm ci`, qui n'installe que ce que le fichier de verrouillage décrit.
- **JDK vulnérable** (`SE-WF-JAVA-RUNTIME-VULNERABLE`, moyen) : version de JDK épinglée dans `setup-java` et touchée par Java4Shell (CVE-2026-114938).
- **Scripts externes sans SRI** (`SE-SAST-WEB-SCRIPT-NO-SRI`, moyen) : balise `<script src="https://…">` sans attribut `integrity`.
- **Images Docker** : base ancienne embarquant OpenSSL 1.1.1 (`SE-DOCKER-OLD-BASE-IMAGE`, moyen) et tag `latest` (`SE-DOCKER-LATEST-TAG`, faible).

### Limites
- Le contrôle du JDK ne voit que les versions épinglées dans les workflows, pas celles des images Docker ni des serveurs.
- La règle SRI ne peut pas dire si un script tiers est légitime ; elle ne vérifie pas non plus la présence d'une Content-Security-Policy.
- Les failles de logiciels installés sur des serveurs (par exemple Cacti) sont hors périmètre : Secu-Echo analyse le contenu d'un dépôt.
- Le support de Spring Boot est une information de la veille (versions 2.7 à 3.5) : à revoir quand le calendrier de support change.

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
