<p align="center">
  <img src="assets/logo.svg" alt="Logo Secu-Echo" width="96" height="96">
</p>

# Secu-Echo

**Secu-Echo** est une GitHub Action open source qui contrôle la sécurité d'un dépôt à chaque push et à chaque pull request. Elle vérifie :

- 🔑 **les secrets** (clés API, jetons, mots de passe, clés privées, fichiers `.env`), dans le code actuel **et dans tout l'historique git** ;
- 📦 **les dépendances** npm et Maven qui ont des failles connues (base publique [OSV.dev](https://osv.dev)), les **paquets malveillants** et les versions de Spring Boot qui ne reçoivent plus de correctifs open source ;
- 🧪 **le code** TypeScript/JavaScript (Angular, Node) et Java (Spring Boot) : XSS, injections, TLS désactivé, hachage faible… ;
- ⚙️ **les workflows GitHub Actions** : permissions trop larges, actions non épinglées par SHA, `pull_request_target` qui exécute le code d'une PR, injection de données non fiables dans un script, `npm install` au lieu de `npm ci`, JDK épinglé sur une version vulnérable ;
- 🐳 **les Dockerfile et les pages web** : images de base anciennes (OpenSSL 1.1.1), tag `latest`, scripts externes sans contrôle d'intégrité (SRI) ;
- 🛡️ **les réglages du dépôt** : protection de la branche principale, alertes Dependabot, secret scanning, push protection.

Le dépôt reçoit une **note de A à F**. Le check **échoue en cas de problème critique**, ce qui bloque la fusion d'une PR si la branche est protégée. Des **issues** sont ouvertes pour chaque nouveau problème et **fermées automatiquement** quand il disparaît. Avec un jeton optionnel, Secu-Echo contrôle aussi les **réglages du dépôt** et ouvre des **PR de correction** (workflows, dépendances).

> 🔒 **Secu-Echo n'affiche jamais la valeur d'un secret.** Seuls le type, le fichier, la ligne et le commit apparaissent. Pour un problème sensible, l'issue publique ne contient aucun détail : elle renvoie seulement au rapport.

---

## Installation (3 étapes, moins de 5 minutes)

1. Créez le fichier `.github/workflows/secu-echo.yml` dans votre dépôt :

   ```yaml
   name: Secu-Echo

   on:
     push:
     pull_request:

   permissions:
     contents: read
     issues: write

   jobs:
     secu-echo:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
           with:
             fetch-depth: 0 # nécessaire pour analyser l'historique git
         - uses: Prim-Spowa/Secu-Echo@<SHA-du-commit> # main
           with:
             admin-token: ${{ secrets.SECU_ECHO_TOKEN }} # optionnel, voir plus bas
   ```

   Remplacez `<SHA-du-commit>` par le SHA complet (40 caractères) du commit de Secu-Echo à utiliser. Un tag comme `@main` fonctionne aussi, mais Secu-Echo vous recommandera alors lui-même de l'épingler.

2. Commitez et poussez : l'analyse démarre.

3. *(Recommandé)* Dans **Settings → Branches**, protégez la branche principale et rendez le check **secu-echo** obligatoire. Une PR avec un problème critique ne pourra plus être fusionnée.

### Équiper tous ses dépôts d'un coup

L'outil en ligne de commande ouvre dans chaque dépôt une PR qui ajoute ce workflow, déjà épinglé par SHA :

```bash
export GH_TOKEN=<jeton avec les droits repo et workflow>   # ou : gh auth login
npx github:Prim-Spowa/Secu-Echo setup --dry-run   # simulation : liste les dépôts à équiper
npx github:Prim-Spowa/Secu-Echo setup             # ouvre les PR
```

Les dépôts archivés, les forks, les dépôts déjà équipés et ceux qui ont déjà une PR d'installation ouverte sont ignorés. Options disponibles : `--repo <nom>` (un seul dépôt), `--owner <compte>`, `--version <branche ou tag>`.

---

## Résultat d'une analyse

- **Résumé de l'exécution** (onglet *Actions*) : note, nombre de problèmes par gravité, tableau détaillé avec une recommandation pour chacun.
- **Journal du job** : même rapport, dans le groupe repliable « Rapport Secu-Echo » (lisible avec `gh run view --log`).
- **Artefact `secu-echo-report`** : `report.md`, `report.json` et **`report.html`**, un rapport autonome lisible hors ligne, à partager ou imprimer.
- **Issues** (label `secu-echo`) : uniquement lors d'un push sur la branche par défaut, jamais sur une PR.
  - Elles sont dédoublonnées d'une analyse à l'autre, avec 20 nouvelles issues au maximum par exécution.
  - Pour les dépendances, il y a **une issue par paquet** : elle liste toutes ses failles et donne la version qui les corrige toutes.
  - Une issue est **fermée automatiquement** quand le problème disparaît, ou quand il est ignoré dans `.secu-echo.yml`.
  - Deux exceptions : une issue de **secret** n'est jamais fermée automatiquement (il faut d'abord révoquer le secret), et rien n'est fermé pour un contrôle qui est resté partiel.
- **PR de correction** (avec `admin-token`, push sur la branche par défaut) :
  - une PR `secu-echo/fix-workflows` qui épingle les actions par SHA et remplace les permissions trop larges ou absentes par `contents: read` ;
  - une PR `secu-echo/fix-gitignore` qui ajoute au `.gitignore` les fichiers `.env` versionnés, avec un rappel : `git rm --cached` et révocation des secrets ;
  - une PR `secu-echo/fix-dep-<paquet>` par dépendance directe vulnérable, 5 au maximum par analyse.

  Elles ne sont jamais fusionnées automatiquement. Il n'y a jamais de PR pour un secret, qu'il faut révoquer, ni pour une dépendance transitive.
- **Sorties** de l'action : `grade` (A à F) et `findings-count`.

### Note de sécurité

| Note | Condition |
|---|---|
| **F** | au moins 1 problème critique |
| **D** | au moins 3 problèmes élevés |
| **C** | 1 ou 2 problèmes élevés |
| **B** | au moins 1 problème moyen, aucun élevé |
| **A** | uniquement des problèmes faibles, ou aucun problème |

Sont **critiques**, notamment, un secret exposé et une dépendance avec une faille de score CVSS supérieur ou égal à 9.

---

## Configuration

### Entrées de l'action

| Entrée | Défaut | Rôle |
|---|---|---|
| `fail-on` | `critique` | Gravité minimale qui fait échouer le check : `critique`, `eleve`, `moyen` ou `faible` |
| `create-issues` | `true` | Ouvrir des issues lors d'un push sur la branche par défaut |
| `resolve-maven` | `true` | Lancer `mvn dependency:list` pour obtenir les vraies versions Maven (voir *Limites*) |
| `config-path` | `.secu-echo.yml` | Fichier de configuration du dépôt |
| `token` | `github.token` | Jeton utilisé pour les issues |
| `admin-token` | *(vide)* | Jeton personnel optionnel, voir ci-dessous |
| `check-settings` | `true` | Contrôler les réglages du dépôt |
| `fix-prs` | `true` | Ouvrir des PR de correction (nécessite `admin-token`) |

### Jeton optionnel `admin-token`

Le `GITHUB_TOKEN` fourni par défaut ne peut ni lire certains réglages, comme la protection de branche ou les alertes Dependabot, ni modifier les fichiers `.github/workflows/`. De plus, une PR qu'il ouvre ne déclenche pas la CI.

Pour activer le contrôle complet des réglages et les PR de correction :
1. Créez un jeton personnel : *fine-grained*, avec *Administration : read*, *Contents : write*, *Pull requests : write* et *Workflows : write*, ou un jeton *classic* avec les scopes `repo` et `workflow`.
2. Enregistrez-le dans le secret `SECU_ECHO_TOKEN` du dépôt.

Sans ce jeton, le rapport indique clairement ce qui n'a pas été vérifié.

### Fichier `.secu-echo.yml` (optionnel)

```yaml
# Chemins exclus de l'analyse (glob)
exclude:
  - "test/fixtures/**"
  - "docs/**"

# Problèmes ignorés : la justification est obligatoire
ignore:
  - rule: SE-SAST-JAVA-CSRF-DISABLED
    path: "src/main/java/com/acme/api/**"
    reason: "API sans état authentifiée par jeton JWT, pas de cookie de session"
```

Les problèmes ignorés restent listés, avec leur justification, dans une section dédiée du rapport. Une configuration invalide (par exemple un `ignore` sans `reason`) est signalée dans le rapport, et l'analyse continue avec la configuration par défaut. Les chemins `node_modules`, `dist`, `target`, `.git` et `*.min.js` sont toujours exclus.

---

## Règles de détection

Les règles sont des fichiers YAML du dossier [`rules/`](rules/), un par règle, chacun avec ses cas de test positifs et négatifs. Ajouter une règle ne demande pas de modifier le moteur.

| Famille | Règles |
|---|---|
| Secrets | AWS, GitHub, Google API, Stripe, Slack, clé privée, JWT, URL de base de données avec mot de passe, mot de passe Spring en clair, affectation générique de secret, fichier `.env` versionné |
| SAST TypeScript/JavaScript | `bypassSecurityTrust*`, `innerHTML` / `document.write`, `eval` / `new Function`, commande système concaténée, TLS désactivé, MD5/SHA-1 |
| SAST Java | injection SQL, commande système concaténée, CSRF désactivé, certificats acceptés sans vérification, MD5/SHA-1 / `NoOpPasswordEncoder` |
| SAST Docker et web | image de base ancienne embarquant OpenSSL 1.1.1 (Debian ≤ bullseye, Ubuntu ≤ 20.04, Alpine ≤ 3.16, CentOS), tag `latest`, balise `<script>` externe sans `integrity` |
| Workflows | `permissions: write-all`, permissions absentes, action non épinglée par SHA, `pull_request_target` + checkout de la PR, injection d'expressions non fiables, `npm install` (au lieu de `npm ci`), JDK épinglé sur une version touchée par Java4Shell |
| Réglages | branche principale non protégée, alertes Dependabot, secret scanning, push protection désactivés |
| Dépendances | failles connues OSV.dev (npm : `package-lock.json` ; Maven : `pom.xml`) ; **paquet malveillant** (avis `MAL-…` ou « Malware in … », toujours critique) ; **Spring Boot < 4.0**, hors support open source |

Exemple de règle :

```yaml
id: SE-SECRET-AWS-ACCESS-KEY
family: secret          # secret | sast | workflow
severity: critique      # critique | eleve | moyen | faible
title: Clé d'accès AWS exposée
files: ['**/*']         # optionnel
excludeFiles: []        # optionnel
detector:
  type: regex           # regex | filename | workflow-permissions | action-pinning | workflow-pr-target | workflow-expression-injection
  pattern: '\b(?<secret>(?:AKIA|ASIA)[A-Z0-9]{16})\b'
  allow: ['EXAMPLE']    # faux positifs connus
recommendation: Désactivez la clé dans la console AWS…
tests:
  positive: ['aws_access_key_id = "AKIA«»ZQ7XK2M4PL9WTR3B"']
  negative: ['aws_access_key_id = "AKIAIOSFODNN7EXAMPLE"']
```

Le groupe nommé `secret` désigne la valeur à masquer. Le marqueur `«»` coupe les secrets factices des cas de test : sans lui, la *push protection* de GitHub bloquerait le push. Il est retiré au moment du test. **Coupez aussi les exemples négatifs** qui ressemblent à de vrais secrets.

---

## Limites connues

- **SAST par motifs** : l'analyse se fait ligne par ligne, avec des expressions régulières. Elle repère des constructions dangereuses, mais ne suit pas le chemin d'une donnée dans le programme. Les règles SAST ne sont donc jamais « critiques », pour ne pas bloquer sur un faux positif.
- **Maven** : `mvn dependency:list` exécute les plugins déclarés dans le `pom.xml` analysé, c'est-à-dire le même code que le build du projet. Sur une PR venant d'un fork, le jeton est en lecture seule. Mettez `resolve-maven: false` pour une simple lecture des `pom.xml` : les versions héritées du parent Spring Boot et les dépendances transitives ne sont alors pas vérifiées, ce que le rapport signale.
- **npm sans `package-lock.json`** : les versions sont approximatives (borne basse des plages) et les dépendances transitives ne sont pas vérifiées. Le rapport le signale.
- **Historique git** : il faut `fetch-depth: 0`. Le premier passage analyse tout l'historique ; les suivants, seulement les nouveaux commits, grâce au cache GitHub Actions. Si le cache est supprimé (après 7 jours sans utilisation), l'analyse complète repart.
- **OSV.dev injoignable** : le contrôle des dépendances est marqué « partiel » et le reste de l'analyse continue.

---

## Contribuer

Vous voulez proposer une règle ou corriger un faux positif ? Suivez le [guide de contribution](CONTRIBUTING.md) : `npm run new-rule -- <famille> <nom>` crée le squelette, et la CI valide ou refuse la règle avec un message clair.

## Veille et nouvelles règles

Chaque mardi :
- le matin, une tâche planifiée publie la veille sécurité de la semaine dans `data/veille/` ;
- l'après-midi, une seconde tâche en tire au plus 3 règles, chacune avec ses tests, et les propose dans une **PR `veille-regles/AAAA-MM-JJ`** à relire.

## Développement

```bash
npm ci
npm test            # tests unitaires et d'intégration (Vitest)
npm run coverage    # couverture (seuil 80 %)
npm run lint && npm run typecheck
npm run build       # régénère dist/ — à commiter : une action JavaScript s'exécute depuis dist/
```

Structure : `src/analyze.ts` (cœur de l'analyse), `src/scanners/` (secrets, historique, dépendances, code), `src/rules/` (moteur de règles), `src/report/` (note et rapport), `src/github/` (issues, cache de l'historique), `src/cli/` (installation), `rules/` (règles YAML).

La CI de ce dépôt lance les tests, vérifie que `dist/` est à jour, puis **Secu-Echo s'analyse lui-même**.

## Documentation

- [Guide utilisateur et documentation technique](docs/06-documentation.md)
- Pipeline du projet : [besoin](docs/01-besoin.md) → [cahier des charges](docs/02-cahier-des-charges.md) → [user stories](docs/03-user-stories.md) → [stories techniques](docs/04-stories-techniques.md)

## Licence

[MIT](LICENSE) — © 2026 Ali Guicheri (Prim-Spowa)
