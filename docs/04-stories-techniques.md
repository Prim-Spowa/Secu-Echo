# 04 — Stack et stories techniques : Secu-Echo (MVP)

> Sources : `docs/02-cahier-des-charges.md` et `docs/03-user-stories.md` (MVP validé le 30/11/2026).
> Statut : **validé le 30/11/2026** (livraison directe sur `main`). Écarts constatés pendant le développement : voir la section 6.

---

## 1. Choix de la stack

**Retenu : une GitHub Action JavaScript écrite en TypeScript, exécutée sur Node 24.**

- **Type de projet.** Une action JavaScript démarre directement sur le runner, sans construire de conteneur. Elle fonctionne sur Linux, Windows et macOS. C'est la forme la plus rapide pour respecter l'objectif de moins de 3 minutes.
- **Runtime.** Node 24 est le seul runtime JavaScript disponible sur les runners GitHub depuis le retrait de Node 20 en septembre 2026 (`runs.using: node24`).
- **Simplicité.** La boîte à outils officielle (`@actions/core`, `@actions/github` avec Octokit, `@actions/cache`, `@actions/artifact`) couvre le résumé, le cache, les artefacts et l'API GitHub. Le même langage sert aussi pour l'outil d'installation, livré en ligne de commande.
- **Maintenance.** TypeScript est proche de l'écosystème Angular d'Ali et le projet mcp-gen l'utilise déjà. Les tests sont écrits avec Vitest, dont la syntaxe est proche de Jasmine.
- **Hébergement.** Aucun : le code est publié dans le dépôt et le dossier `dist/` est compilé et commité, comme l'exige une action JavaScript.

**Alternative : une action Docker en Go.** Elle produirait un binaire unique et rapide, mais l'action ne tournerait que sur des runners Linux, chaque exécution reconstruirait l'image, et ce serait un langage nouveau pour Ali. Java/Spring Boot a été écarté : démarrage lent de la JVM et image Docker lourde, ce qui ne convient pas à une analyse lancée à chaque push.

### Bibliothèques

| Besoin | Choix |
|--------|-------|
| API GitHub, résumé, cache, artefacts | `@actions/core`, `@actions/github`, `@actions/cache`, `@actions/artifact` |
| Lecture YAML (règles, workflows, configuration) | `yaml` |
| Validation des règles et de la configuration | `zod` |
| Correspondance de chemins (exclusions) | `picomatch` |
| Bundle `dist/` | `esbuild` |
| Tests, lint | `vitest`, `eslint` + `typescript-eslint` |
| Failles connues | API publique OSV.dev (`/v1/querybatch` et `/v1/vulns/{id}`) |

## 2. Architecture

```
Secu-Echo/
├── action.yml                    # Métadonnées de l'action (node24, entrées, sorties)
├── dist/index.js                 # Bundle commité (généré par esbuild)
├── rules/                        # Règles déclaratives (YAML), une par fichier
│   ├── secrets/   sast/typescript/   sast/java/   workflows/
├── src/
│   ├── main.ts                   # Orchestration : config → scanners → rapport → issues → statut
│   ├── config.ts                 # Lecture et validation de .secu-echo.yml
│   ├── findings.ts               # Modèle Finding, gravités, empreinte, masquage
│   ├── rules/                    # Chargement, validation et moteur d'exécution des règles
│   ├── scanners/
│   │   ├── files.ts              # Parcours des fichiers (exclusions, binaires, taille max)
│   │   ├── secrets.ts            # Arbre de travail actuel
│   │   ├── history.ts            # Historique git (complet ou incrémental)
│   │   ├── dependencies/         # npm.ts, maven.ts, osv.ts, severity.ts
│   │   ├── sast.ts
│   │   └── workflows.ts
│   ├── report/                   # grade.ts (note A–F), markdown.ts (résumé + fichier)
│   ├── github/issues.ts          # Création et déduplication des issues
│   └── cli/setup.ts              # Outil d'installation sur tous les dépôts
├── tests/                        # Tests unitaires + jeux de données
├── .github/workflows/            # CI du projet + auto-analyse par Secu-Echo
└── .secu-echo.yml                # Configuration propre (exclut rules/ et tests/fixtures/)
```

**Flux d'une analyse :**
1. Lecture de la configuration.
2. Chargement des règles.
3. Exécution des scanners (arbre de travail, historique, dépendances, SAST, workflows), qui produisent une liste de `Finding`.
4. Filtrage par les exclusions et les problèmes ignorés.
5. Calcul de la note.
6. Rapport (résumé de l'exécution + artefact `report.md` / `report.json`).
7. Issues : uniquement sur un push vers la branche par défaut.
8. Échec du check s'il y a au moins un problème critique.

**Modèle `Finding`.**
- Champs : `ruleId`, `family`, `severity`, `title`, `file`, `line`, `commit?`, `sensitive`, `recommendation`, `fingerprint`.
- **Il ne contient jamais la valeur d'un secret.** Le masquage est donc garanti par construction, et non par un filtre ajouté après coup.

**Format d'une règle (YAML) :**

```yaml
id: SE-SECRET-AWS-ACCESS-KEY
family: secret            # secret | sast | workflow
severity: critique
title: Clé d'accès AWS exposée
languages: [any]          # ou typescript, java…
files: ["**/*"]
detector:
  type: regex             # regex | workflow-permissions | action-pinning
  pattern: '\b(AKIA|ASIA)[A-Z0-9]{16}\b'
  allow: ['EXAMPLE']      # faux positifs connus
recommendation: Révoquez la clé dans la console AWS, générez-en une nouvelle…
tests:
  positive: ['aws_key = "AKIA«»ZZZZZZZZZZZZZZZZ"']   # «» est retiré au moment du test
  negative: ['aws_key = "AKIAIOSFODNN7EXAMPLE"']
```

Le marqueur `«»` coupe les secrets factices écrits dans le dépôt Secu-Echo lui-même. Ainsi, ni la protection anti-fuite de GitHub (push protection) ni notre propre analyse ne les prennent pour de vrais secrets.

---

## 3. Stories techniques

Ordre de développement : **une tranche verticale d'abord** (secrets → rapport → check), puis l'ajout des autres contrôles.

### TS-01 · Socle du projet — couvre US-01 (en partie)
- **Résumé :** projet TypeScript, `action.yml` en `node24`, bundle esbuild vers `dist/`, Vitest, ESLint, licence MIT, README minimal.
- **Tâches :**
  - [ ] `package.json`, `tsconfig.json` (strict), ESLint, Vitest
  - [ ] `action.yml` : entrées `token` (par défaut `github.token`), `config-path`, `fail-on` (par défaut `critique`) ; sorties `grade` et `findings-count`
  - [ ] Script `build` (esbuild → `dist/index.js`) et script `check-dist`
  - [ ] Workflow CI : lint, test, build, puis vérification que `dist/` est à jour
  - [ ] `LICENSE` (MIT), `.gitignore`, README squelette
- **Points d'attention :** le workflow CI applique déjà nos propres règles (permissions minimales, actions épinglées par SHA).
- **DoD :** `npm test` et `npm run build` passent, la CI est verte et `dist/` est à jour.
- **Estimation :** 0,5 j

### TS-02 · Modèle Finding, masquage et configuration — US-02, US-06
- **Résumé :** types `Finding` et `Severity`, empreinte stable, lecture et validation de `.secu-echo.yml`, filtrage des exclusions et des problèmes ignorés.
- **Tâches :**
  - [ ] `Severity` = critique | élevé | moyen | faible, avec l'ordre de tri
  - [ ] Empreinte = sha256(`ruleId` + `file` + contexte normalisé). Pour un secret, le contexte est le commit d'apparition ou le chemin, **jamais la valeur**
  - [ ] Schéma zod de `.secu-echo.yml` : `exclude: [glob]`, `ignore: [{ rule, path?, reason }]`, `reason` obligatoire
  - [ ] Une configuration invalide produit un message dans le rapport et l'analyse continue avec la configuration par défaut
  - [ ] Appel de `core.setSecret()` sur toute valeur détectée, pour masquer les journaux en filet de sécurité
- **Points d'attention :** un test global vérifie que le JSON du rapport, le Markdown et le corps des issues ne contiennent jamais la valeur d'un secret de test.
- **DoD :** tests unitaires sur la configuration (valide, invalide, `reason` manquant) et sur l'empreinte (stable si la ligne change).
- **Estimation :** 1 j

### TS-03 · Moteur de règles déclaratives — US-21
- **Résumé :** chargement des fichiers `rules/**/*.yml`, validation, et exécution des détecteurs `regex`, `workflow-permissions` et `action-pinning`. Les règles sont embarquées dans le bundle au moment du build.
- **Tâches :**
  - [ ] Schéma zod d'une règle : identifiant unique, champs obligatoires, au moins un test positif et un négatif
  - [ ] Détecteur `regex` : motif, `allow`, filtre par extension de fichier et par langage
  - [ ] Interface `Detector` extensible
  - [ ] Test générique : pour chaque règle, le positif est détecté et le négatif ne l'est pas (marqueur `«»` retiré)
  - [ ] Build : les règles sont sérialisées dans le bundle
- **Points d'attention :** les expressions régulières doivent rester linéaires (pas de backtracking catastrophique). Une ligne de plus de 4 000 caractères est ignorée, comme un fichier minifié.
- **DoD :** une règle invalide fait échouer `npm test` avec un message explicite.
- **Estimation :** 1,5 j

### TS-04 · Secrets dans l'arbre actuel — US-04
- **Résumé :** parcours des fichiers (binaires, `node_modules`, `.git` et fichiers de plus de 1 Mo ignorés) et règles de secrets initiales.
- **Règles initiales :**
  - clés AWS ;
  - jetons GitHub (`ghp_`, `gho_`, `github_pat_`…) ;
  - clés Google API ;
  - clés Stripe ;
  - jetons Slack ;
  - clés privées (`-----BEGIN … PRIVATE KEY-----`) ;
  - JWT ;
  - URL de base de données avec mot de passe ;
  - affectation générique `password|secret|api_key = "…"` (gravité élevé) ;
  - fichier `.env` versionné (`.env.example` et `.env.sample` exclus).
- **DoD :** chaque règle a ses tests ; un fichier de test plaçant un secret par type est entièrement détecté.
- **Estimation :** 1,5 j

### TS-05 · Secrets dans l'historique git — US-05
- **Résumé :**
  - **Premier passage :** analyse de `git log -p --all` sur tout l'historique.
  - **Passages suivants :** analyse des seuls commits `before..after` de l'événement push.
  - Le « déjà analysé » est mémorisé par une entrée `@actions/cache` (clé `secu-echo-history-<repo>`).
- **Tâches :**
  - [ ] Lecture du diff (lignes ajoutées uniquement), avec le commit et le fichier
  - [ ] Détection d'un historique tronqué : le README impose `fetch-depth: 0`, sinon le rapport signale un « historique partiel »
  - [ ] Pas de doublon entre un secret présent dans l'arbre actuel et le même secret dans l'historique
- **Points d'attention :** le cache est supprimé après 7 jours sans utilisation, ce qui relance une analyse complète. C'est acceptable.
- **DoD :** test sur un dépôt git créé dans le test (secret ajouté puis supprimé) qui vérifie le commit d'apparition.
- **Estimation :** 1 j

### TS-06 · Dépendances npm et client OSV — US-07
- **Résumé :**
  - Lecture de `package-lock.json` (v2/v3), qui donne les versions exactes et les dépendances transitives.
  - Sans lockfile, lecture de `package.json` avec des versions « approximatives », signalées dans le rapport.
  - Requêtes groupées à OSV (`querybatch`, 1 000 paquets maximum par requête), puis détail de chaque faille.
- **Gravité, dans cet ordre de priorité :**
  1. `database_specific.severity` de l'avis GitHub : CRITICAL → critique, HIGH → élevé, MODERATE → moyen, LOW → faible ;
  2. sinon, score CVSS v3 calculé à partir du vecteur : 9 ou plus → critique, à partir de 7 → élevé, à partir de 4 → moyen, en dessous → faible.
- **Points d'attention :**
  - Si l'API est injoignable, le rapport indique « contrôle des dépendances partiel » au lieu de faire échouer l'analyse.
  - Délai d'attente de 20 s et 2 nouvelles tentatives.
- **DoD :** tests avec des réponses OSV enregistrées (pas d'appel réseau dans les tests unitaires).
- **Estimation :** 1,5 j

### TS-07 · Dépendances Maven — US-08
- **Résumé :**
  - Avec Maven présent sur le runner (installé sur les runners Ubuntu GitHub) : `mvn -q dependency:list`, qui donne les versions résolues, y compris celles imposées par le parent Spring Boot.
  - Sinon : lecture du `pom.xml`, limitée aux versions explicites et aux propriétés `${…}`, signalée comme « approximative ».
- **Points d'attention :** `mvn` exécute les plugins déclarés par le projet analysé. C'est le même code que le build du dépôt, mais sur une PR venant d'un fork, le jeton est en lecture seule. Le rapport le documente.
- **DoD :** tests sur un `pom.xml` d'exemple (sans Maven) et sur une sortie `dependency:list` enregistrée.
- **Estimation :** 1 j

### TS-08 · Workflows : permissions et épinglage — US-13, US-14
- **Résumé :** analyse YAML de `.github/workflows/*.yml` par les détecteurs `workflow-permissions` et `action-pinning`.
- **Règles :**
  - `write-all` → élevé ;
  - aucune déclaration de permissions, ni au niveau du workflow ni au niveau du job → moyen ;
  - action tierce référencée par un tag ou une branche plutôt que par un SHA de 40 caractères → moyen.
  - Les actions locales (`./…`) et les images `docker://…@sha256` sont considérées comme conformes.
- **DoD :** tests sur des workflows d'exemple (conformes et non conformes), avec la ligne exacte rapportée.
- **Estimation :** 1 j

### TS-09 · SAST TypeScript et Java — US-11, US-12
- **Résumé :** 5 règles regex par langage, telles que listées dans les user stories. Les fichiers de test (`*.spec.ts`, `src/test/**`) sont exclus par défaut.
- **Limite assumée :** l'analyse se fait ligne par ligne, sans arbre syntaxique. Elle détecte des motifs, pas des flux de données. Le README le dit clairement, et la veille hebdomadaire affinera les règles.
- **DoD :** chaque règle a ses tests positifs et négatifs ; le jeu de données de test contient un exemple Angular et un exemple Spring.
- **Estimation :** 1,5 j

### TS-10 · Rapport, note et statut — US-17, US-18
- **Résumé :**
  - Résumé Markdown dans `core.summary`.
  - Artefacts `report.md` et `report.json` téléversés (nom `secu-echo-report`).
  - Sorties `grade` et `findings-count`.
  - `core.setFailed` dès qu'il y a un problème au niveau de `fail-on` ou au-dessus.
- **Barème proposé pour la note (à valider) :**
  - **F** : au moins 1 problème critique
  - **D** : au moins 3 problèmes élevés
  - **C** : 1 ou 2 problèmes élevés
  - **B** : au moins 1 problème moyen, aucun élevé
  - **A** : uniquement des problèmes faibles, ou aucun problème
- **Contenu du rapport :** les problèmes sensibles y sont listés avec le type, le fichier, la ligne et le commit, sans valeur. Il contient aussi une section « ignorés » avec leurs justifications et une section « contrôles partiels ».
- **DoD :** tests de la note et un test d'instantané (snapshot) du Markdown.
- **Estimation :** 1 j

### TS-11 · Issues sans détail sensible — US-19
- **Résumé :**
  - Uniquement sur un **push vers la branche par défaut**, jamais sur une PR : on évite le bruit et les PR venant de forks n'ont pas les droits.
  - Label `secu-echo`, et empreinte dans un commentaire HTML caché du corps de l'issue.
  - Déduplication par recherche des issues ouvertes qui portent ce label.
- **Issue sensible :**
  - titre « Secu-Echo : problème critique détecté » ;
  - corps limité à « voir le rapport de l'exécution n° X » ;
  - pour un secret, la procédure de révocation.
- **Permissions requises :** `issues: write`. Si elle manque, un avertissement apparaît dans le rapport.
- **DoD :** tests avec Octokit simulé (création, pas de doublon, corps sensible sans fichier ni ligne).
- **Estimation :** 1 j

### TS-12 · Outil d'installation — US-03
- **Résumé :** commande `npx github:Prim-Spowa/Secu-Echo setup`, ou `npm run setup` depuis un clone.
- **Fonctionnement :**
  - Le jeton est lu dans `GH_TOKEN` ou fourni par `gh auth token`.
  - L'outil liste les dépôts du compte et ignore les dépôts archivés, les forks, ceux qui ont déjà `.github/workflows/secu-echo.yml` et ceux où une PR `secu-echo/setup` est déjà ouverte.
  - Dans chaque dépôt restant, il crée une branche, le fichier du workflow et une PR.
  - Options : `--dry-run` (liste sans rien modifier), `--repo <nom>` (un seul dépôt).
- **Workflow installé :** déclencheurs `push` et `pull_request`, `fetch-depth: 0`, permissions `contents: read` et `issues: write`, action épinglée par SHA.
- **DoD :** tests avec Octokit simulé ; récapitulatif des dépôts traités et ignorés, avec la raison.
- **Estimation :** 1 j

### TS-13 · Orchestration, auto-analyse et démo — US-01, US-27
- **Résumé :**
  - `main.ts` enchaîne l'ensemble ; une erreur dans un scanner devient un « contrôle partiel » au lieu de faire tomber l'analyse.
  - Secu-Echo s'analyse lui-même dans sa CI (`uses: ./`).
  - README d'installation en 3 étapes.
  - Démonstration sur un dépôt bac à sable.
- **DoD :** une exécution réelle sur le bac à sable détecte un secret factice, une dépendance vulnérable et une action non épinglée, échoue en F, et ouvre une issue sans détail.
- **Estimation :** 1 j

**Total MVP estimé : environ 14 jours de développement.** Avec Claude Code, la majeure partie se fait en quelques sessions ; la démo réelle dépend de ton dépôt bac à sable.

---

## 4. Definition of Done commune
- Le code est en TypeScript strict, sans `any` non justifié, et le lint passe.
- Tests unitaires Vitest : verts, avec une couverture de 80 % ou plus sur `src/`.
- `dist/` est régénéré et à jour (vérifié en CI).
- Aucune valeur de secret ne sort dans les journaux, le rapport, les issues ou les artefacts (test global).
- Les commentaires utiles sont présents ; `PROJET.md` est mis à jour.

## 5. Points à valider
1. **Barème de la note A–F** (TS-10).
2. **Issues uniquement sur un push vers la branche par défaut**, jamais sur une PR (TS-11).
3. **Dépôt bac à sable pour la démo :** je n'ai accès qu'à Secu-Echo. Il faut que tu crées un dépôt vide (par exemple `Prim-Spowa/secu-echo-sandbox`), ou que la démo se limite aux tests automatisés.
4. **Façon de livrer le code dans Secu-Echo :** sur une branche `dev` avec une PR vers `main` à la fin du MVP, ou directement sur `main`.

## 6. Écarts pendant le développement (30/11/2026)

- **Chargement des règles** : elles sont lues au moment de l'exécution depuis `rules/`, et non sérialisées dans le bundle. GitHub télécharge le dépôt complet de l'action, donc le dossier est toujours présent. Le build est plus simple et `dist/` n'a pas à être régénéré pour une règle.
- **Format des règles** : le champ `languages` a été retiré, car les motifs `files` et `excludeFiles` suffisent. Deux éléments ont été ajoutés : un détecteur `filename` (pour `.env`) et l'option `allowLine`.
- **Dépendances** : les problèmes de dépendances viennent des données OSV, pas de règles YAML. Ils utilisent les identifiants `SE-DEP-NPM-VULNERABLE` et `SE-DEP-MAVEN-VULNERABLE`.
- **Gravité des règles SAST** : aucune règle SAST n'est critique, pour ne pas bloquer sur un faux positif d'une analyse par motifs.
- **Nouvelle entrée `resolve-maven`** (par défaut `true`) : permet de ne pas exécuter Maven sur un dépôt.
- **Limite de 20 nouvelles issues par exécution**, pour ne pas inonder un dépôt au premier passage.
- **Le marqueur `«»` s'applique aussi aux exemples négatifs** : la push protection de GitHub a bloqué une clé de test Stripe.

---

## 7. Lot 2 — stories techniques (30/11/2026)

> Lancé à la demande d'Ali après la livraison du MVP (« go et après fais le lot 2 »).
> Nouvelle entrée commune : **`admin-token`**, un jeton personnel optionnel stocké en secret du dépôt. Il est nécessaire pour lire les réglages protégés et pour modifier `.github/workflows/` : le `GITHUB_TOKEN` ne peut jamais écrire dans ce dossier. Sans ce jeton, les fonctions concernées sont marquées « partielles » dans le rapport.

| TS | Couvre | Résumé | Est. |
|---|---|---|---|
| TS-14 | US-19 (amélioration issue de la démo Voxtrait) | **Issues de dépendances regroupées par paquet** : une issue par `paquet@version`, qui liste toutes ses failles, avec la gravité maximale. Le rapport garde le détail faille par faille. | 0,5 j |
| TS-15 | US-20 | **Fermeture automatique** sur un push vers la branche par défaut : chaque issue Secu-Echo ouverte dont l'empreinte n'est plus détectée est fermée avec un commentaire. **Garde-fous** : jamais pour un secret, qui doit être révoqué puis fermé à la main (et l'analyse incrémentale de l'historique ne le revoit pas) ; jamais pour une famille dont le contrôle est partiel ; jamais pour un problème ignoré par la configuration, qui est fermé avec la mention « ignoré ». La famille est enregistrée dans le marqueur caché de l'issue. | 0,5 j |
| TS-16 | US-15 | Deux nouveaux détecteurs : `workflow-pr-target` (`pull_request_target` combiné à un checkout du code de la PR, **critique**) et `workflow-expression-injection` (`${{ github.event.… }}` non fiable dans `run:` ou dans `script:` de github-script, **élevé**, sensible). | 0,5 j |
| TS-17 | US-09, US-10 | **Scanner des réglages du dépôt** (famille `settings`), via l'API GitHub. Sans `admin-token` : règles de branche (rulesets) lisibles en lecture, et le reste marqué partiel. Avec `admin-token` : protection classique de branche (élevé), alertes Dependabot (moyen), secret scanning (moyen) et push protection (moyen) si l'API les expose. | 1 j |
| TS-18 | US-22 | **PR de correction des workflows**, branche `secu-echo/fix-workflows`, une PR pour tous les workflows : épinglage par SHA (le tag est résolu via l'API, la version est gardée en commentaire), `write-all` remplacé et permissions absentes complétées par `contents: read`. Le corps de la PR demande de vérifier les permissions nécessaires. Nécessite `admin-token`. | 1 j |
| TS-19 | US-23 | **PR de montée de version**, une par dépendance directe, branche `secu-echo/fix-dep-<paquet>`. npm : `npm install <paquet>@<version> --package-lock-only --ignore-scripts`. Maven : remplacement de la version littérale ou de la propriété dans le pom. Les dépendances transitives ou gérées par un parent ne sont pas corrigées : le rapport le précise. Pas de doublon si la PR existe déjà. | 1 j |
| TS-20 | US-25, US-26 | **Tâche planifiée « Veille sécurité → règles Secu-Echo »**, le mardi après-midi. Elle lit `data/latest.json`, écrit le matin par la tâche existante « Veille du mardi », qui fait déjà la recherche et la section sécurité du Dojo. Elle propose des règles YAML avec leurs tests dans une PR sur Secu-Echo, puis ajoute un élément « Secu-Echo » (règles proposées et lien vers la PR) à la section sécurité du Dojo du jour, et envoie une notification. | 0,5 j |

**Point d'attention commun** — pas de boucle : les issues, fermetures et PR ne sont produites que sur un **push vers la branche par défaut**, jamais sur une PR ni sur une branche `secu-echo/*`.
