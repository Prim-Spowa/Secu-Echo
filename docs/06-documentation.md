# 06 — Documentation : Secu-Echo (MVP)

> Versions livrées : MVP, lot 2 et stories « Could », le 30/11/2026, version **1.0.0** (`package.json`, notes dans `CHANGELOG.md`). Le lot 2 est décrit dans la partie 3, les stories « Could » dans la partie 4.
> Sources : `02-cahier-des-charges.md`, `03-user-stories.md`, `04-stories-techniques.md`, le code et la démonstration sur Voxtrait (PR #41).
> Le [README](../README.md) contient l'installation pas à pas, la configuration et le format des règles. Ce document ne le répète pas : il le complète.

---

# Partie 1 — Documentation utilisateur

## À quoi sert Secu-Echo ?

Secu-Echo vérifie automatiquement la sécurité d'un dépôt GitHub **à chaque push et à chaque pull request**. Il répond à une question simple : *« Est-ce que ce que je viens de pousser expose un secret, embarque une dépendance vulnérable ou ouvre une faille ? »*

Il contrôle quatre familles de problèmes :

| Famille | Exemples |
|---|---|
| Secrets | Clé AWS, jeton GitHub, mot de passe de base de données, fichier `.env` versionné, y compris dans les anciens commits |
| Dépendances | `next@14.2.35` avec une faille d'exécution de code à distance connue |
| Code | `bypassSecurityTrustHtml` sur une donnée externe, requête SQL concaténée en Java |
| Workflows | `permissions: write-all`, `actions/checkout@v4` non épinglé par SHA |

## Comment l'utiliser

1. **Installer** l'action : à la main (3 étapes dans le README) ou avec `npx github:Prim-Spowa/Secu-Echo setup`, qui ouvre une PR dans chaque dépôt.
2. **Pousser du code.** L'analyse dure en général moins d'une minute : environ 15 s sur Voxtrait, avec 108 commits d'historique.
3. **Lire le résultat** :
   - le **check** passe en vert, ou en rouge s'il y a un problème critique ;
   - l'onglet **Actions → Summary** affiche la note de A à F et le tableau des problèmes, avec une recommandation pour chacun ;
   - le même rapport est dans le **journal** du job (groupe « Rapport Secu-Echo ») et dans l'artefact `secu-echo-report` (`report.md` et `report.json`) ;
   - sur la branche principale, des **issues** portant le label `secu-echo` sont ouvertes.
4. **Corriger**, ou **justifier** dans `.secu-echo.yml` quand l'alerte ne s'applique pas à votre cas (voir la FAQ).

## Lire la note

| Note | Signification |
|---|---|
| A | Rien à signaler, ou seulement des problèmes faibles |
| B | Au moins un problème moyen, aucun élevé |
| C | 1 ou 2 problèmes élevés |
| D | 3 problèmes élevés ou plus |
| F | Au moins un problème critique : **le check échoue** |

## Cas particuliers

- **Problème sensible (secret, faille grave) :** l'issue publique dit seulement « problème critique détecté, voir le rapport », sans fichier ni type. C'est voulu : le dépôt peut être public. Le détail, sans aucune valeur de secret, se trouve dans le rapport.
- **Secret détecté :** le supprimer du code ne suffit pas. Il reste dans l'historique git, et Secu-Echo continuera de le signaler avec le commit où il est apparu. Il faut **révoquer** le secret ; l'issue rappelle la procédure.
- **Pull request :** l'analyse tourne et le check s'affiche, mais aucune issue n'est ouverte. Les issues ne sont créées que lors d'un push sur la branche par défaut.
- **Premier passage :** tout l'historique git est analysé. Les passages suivants n'analysent que les nouveaux commits.

## Limitations connues

- **SAST par motifs :** les alertes de code sont des indices à vérifier, pas des certitudes. Elles ne sont jamais critiques.
- **Une issue par faille :** sur un projet qui a beaucoup de failles sur une même dépendance (13 pour `next` sur Voxtrait), cela fait beaucoup d'issues. La limite est de 20 par analyse. Le regroupement par dépendance est prévu au lot 2. D'ici là, il est possible de mettre `create-issues: 'false'`.
- **Correction automatique, réglages du dépôt, fermeture automatique des issues résolues, veille hebdomadaire :** prévus au lot 2, pas encore livrés.
- **Maven :** la résolution par `mvn` n'a pas encore été validée sur un vrai projet Spring Boot. Elle est couverte par les tests seulement.
- **Langages :** seuls TypeScript/JavaScript et Java sont analysés par le SAST.

## FAQ

**Le check est rouge à cause d'une fausse alerte. Que faire ?**
Ajoutez-la dans `.secu-echo.yml`, à la racine du dépôt :

```yaml
ignore:
  - rule: SE-SECRET-ENV-FILE      # identifiant affiché dans le rapport
    path: ".env.test"            # optionnel : limite l'exception à ce chemin
    reason: "Identifiants de la base de test locale uniquement"
```

La justification est obligatoire. Le problème reste visible dans la section « ignorés » du rapport.

**Comment exclure des fichiers de test ou des exemples ?**
Ajoutez `exclude: ["tests/fixtures/**"]` dans `.secu-echo.yml`.

**Je veux bloquer aussi sur les problèmes élevés.**
Ajoutez `with: fail-on: eleve` à l'étape Secu-Echo du workflow.

**Le rapport dit « contrôle partiel ». Pourquoi ?**
Un contrôle n'a pas pu aller jusqu'au bout. Les causes possibles :
- l'historique est tronqué : il faut `fetch-depth: 0` sur `actions/checkout` ;
- il n'y a pas de `package-lock.json` ;
- Maven n'est pas utilisable ;
- OSV.dev est injoignable.

Le reste de l'analyse est valide.

**Les identifiants de ma base locale sont signalés.**
Les URL vers `localhost`, `127.0.0.1` ou `[::1]` sont ignorées. Pour un autre hôte de développement (un service docker nommé `db`, par exemple), utilisez `ignore`.

**Secu-Echo affiche-t-il mes secrets dans les journaux ?**
Non. Les valeurs ne sont jamais copiées dans le modèle de données des problèmes. En plus, elles sont déclarées à GitHub, qui les masque (`***`) si elles apparaissaient ailleurs dans le journal.

---

# Partie 2 — Documentation technique

## Architecture

```
action.yml ──► dist/index.js (bundle esbuild, node24)
                  │
src/index.ts ─► src/main.ts            entrées/sorties Actions, cache, rapport, issues, statut
                  │
                  ├─► src/github/history-cache.ts   plage d'historique (all | <sha>..HEAD) via @actions/cache
                  ├─► src/analyze.ts                cœur indépendant de GitHub Actions
                  │      ├─ config.ts               .secu-echo.yml (zod), exclusions, ignorés
                  │      ├─ rules/loader.ts         lecture et validation de rules/**/*.yml
                  │      ├─ rules/engine.ts         détecteurs regex | filename | workflow-permissions | action-pinning
                  │      ├─ scanners/files.ts       git ls-files, binaires et fichiers > 1 Mo ignorés
                  │      ├─ scanners/secrets.ts     arbre actuel
                  │      ├─ scanners/history.ts     flux « git log -p », lignes ajoutées seulement
                  │      ├─ scanners/dependencies/  npm.ts, maven.ts, osv.ts, severity.ts, index.ts
                  │      └─ scanners/code.ts        règles sast + workflow
                  ├─► src/report/                   grade.ts (A–F), markdown.ts (Markdown + JSON)
                  └─► src/github/issues.ts          issues dédoublonnées, contenu masqué si sensible

src/cli.ts ─► src/cli/setup.ts (logique) + src/cli/octokit-setup.ts (appels GitHub) ──► dist/cli.js
```

**Principe de conception :** les accès externes (API GitHub, cache, OSV, Maven) passent par des interfaces injectables (`IssuesApi`, `SetupApi`, `CacheApi`, `OsvClient` avec `fetch` injectable, `MavenRunner`). La logique se teste ainsi sans réseau.

## Modèle de données

**`Finding`** (`src/findings.ts`)
- **Champs :** `ruleId`, `family` (secret | dependency | sast | workflow), `severity` (critique | eleve | moyen | faible), `title`, `file`, `line?`, `commit?`, `sensitive`, `recommendation`, `detail?`, `fingerprint`.
- **Invariant de sécurité : aucun champ ne contient une valeur de secret.** Les valeurs ne vivent que dans `RawMatch.value` (mémoire) et `AnalyzeResult.secretValues` (masquage). Ne jamais ajouter de champ « extrait » ou « snippet » pour la famille `secret`.

**Empreinte** = sha256(`ruleId`, `file`, contexte), tronqué à 16 caractères. Elle sert à dédoublonner les issues d'une analyse à l'autre. Le contexte dépend de la famille :

| Famille | Contexte de l'empreinte |
|---|---|
| Secret dans l'arbre actuel | `tree:<rang de la correspondance dans le fichier>` |
| Secret dans l'historique | `commit:<sha>` |
| SAST | ligne de code normalisée |
| Workflow | valeur `uses:` ou `missing` |
| Dépendance | `<paquet>@<version>:<id de la faille>` |

**Rapport JSON** : `repository`, `commit`, `generatedAt`, `grade`, `counts`, `findings[]`, `ignored[]` (`{ finding, reason }`), `partialChecks[]` (`{ check, reason }`), `configError?`, `runUrl?`.

## Interface de l'action

- **Entrées :** `token`, `config-path`, `fail-on`, `create-issues`, `resolve-maven` (voir `action.yml`).
- **Sorties :** `grade`, `findings-count`.
- **Permissions requises :** `contents: read`. Ajouter `issues: write` pour les issues.

## Dépendances externes

| Dépendance | Usage | Remarque |
|---|---|---|
| OSV.dev `POST /v1/querybatch`, `GET /v1/vulns/{id}` | Failles connues | 1 000 paquets par lot, 20 s de délai, 2 nouvelles tentatives, panne = contrôle partiel |
| `@actions/core`, `github`, `cache`, `artifact` | Boîte à outils Actions | Modules ESM : bundle ESM avec `createRequire` (voir `scripts/build.mjs`) |
| `git` (runner) | `ls-files`, `log -p`, `rev-parse`, `cat-file` | Présent sur les runners GitHub |
| `mvn` (runner) | `dependency:list` | Optionnel (`resolve-maven`) ; exécute les plugins du projet analysé |
| `yaml`, `zod`, `picomatch` | Règles, configuration, motifs glob | — |

## Lancer les tests

```bash
npm ci
npm test              # 149 tests, environ 5 s
npm run coverage      # seuils : 80 % lignes, fonctions et instructions ; 70 % branches (actuel : environ 94 %)
npm run lint && npm run typecheck
npm run build         # régénère dist/ : à commiter
```

| Fichier de test | Ce qu'il couvre |
|---|---|
| `tests/rules.test.ts` | Chaque cas positif et négatif de chaque règle YAML, et la validation des règles |
| `tests/analyze.test.ts` | Analyse complète sur un dépôt git temporaire, et **le test anti-fuite** |
| `tests/main.test.ts` | Point d'entrée de l'action avec `@actions/*` simulés |
| `tests/helpers.ts` | Les secrets factices sont assemblés à l'exécution (`FAKE`) : ils n'existent jamais en clair dans le dépôt |

**CI** (`.github/workflows/ci.yml`) : lint, types, tests avec couverture, vérification que `dist/` est à jour, puis **auto-analyse** (`uses: ./`).

## Points de vigilance pour la maintenance

1. **`dist/` doit être à jour.** Les utilisateurs exécutent `dist/index.js`, pas `src/`. La CI échoue sinon.
2. **Secrets factices :** dans `rules/`, coupez chaque exemple qui ressemble à un vrai secret avec `«»`, **y compris les exemples négatifs**. La push protection de GitHub a déjà bloqué une clé de test Stripe. Dans les tests TypeScript, utilisez `FAKE` (concaténation).
3. **Expressions régulières :** elles sont appliquées ligne par ligne, et les lignes de plus de 4 000 caractères sont ignorées. Évitez les quantificateurs imbriqués, qui provoquent un backtracking catastrophique.
4. **Règles critiques = blocage.** Une nouvelle règle critique peut faire échouer les CI de tous les dépôts équipés. Préférez `eleve` tant que le taux de faux positifs n'est pas connu. Exemple vécu : les URL de base locales sur Voxtrait.
5. **Épinglage :** les dépôts installés par `setup` pointent un SHA précis de Secu-Echo. Une correction n'est pas propagée automatiquement : il faut mettre à jour le SHA, ou relancer `setup` sur un dépôt sans workflow. Prévoir des tags de version (`v1.x`) à terme.
6. **API GitHub :** les journaux signalent que l'endpoint REST `POST /repos/{owner}/{repo}/issues` est déprécié, avec un retrait annoncé pour le 10 mars 2028. Il faudra suivre la mise à jour d'Octokit.
7. **Cache de l'historique :** clé `secu-echo-history-<sha>-<runId>`, restauration par le préfixe `secu-echo-history-`. Un commit mémorisé introuvable (après un rebase ou un force-push) relance une analyse complète.
8. **Ajouter un écosystème de dépendances** : écrire un extracteur qui renvoie des `DeclaredPackage[]` (sur le modèle de `npm.ts`), l'ajouter dans `scanners/dependencies/index.ts` avec le nom d'écosystème OSV, puis écrire les tests avec un faux serveur OSV.

## Zones encore floues

- Pas de validation réelle de `mvn dependency:list`, ni de l'outil `setup` contre l'API GitHub (couverts par des tests simulés uniquement).
- Barème exact de la note : validé, mais sans pondération par nombre de problèmes moyens (un dépôt avec 1 ou 40 problèmes moyens obtient B).
- Le résumé GitHub peut être tronqué au-delà de 1 Mo sur un dépôt avec des centaines de problèmes. Ce cas n'a pas été observé (52 problèmes sur Voxtrait).

## Traçabilité

| User story | Story technique | Code principal |
|---|---|---|
| US-01 | TS-01, TS-13 | `action.yml`, `src/main.ts` |
| US-02 | TS-02 | `src/config.ts` |
| US-03 | TS-12 | `src/cli/` |
| US-04 | TS-04 | `src/scanners/secrets.ts`, `rules/secrets/` |
| US-05 | TS-05 | `src/scanners/history.ts`, `src/github/history-cache.ts` |
| US-06 | TS-02 | `src/findings.ts`, test anti-fuite |
| US-07, US-08 | TS-06, TS-07 | `src/scanners/dependencies/` |
| US-11, US-12 | TS-09 | `rules/sast/` |
| US-13, US-14 | TS-08 | `rules/workflows/`, `src/rules/engine.ts` |
| US-17, US-18 | TS-10 | `src/report/`, `src/main.ts` |
| US-19 | TS-11 | `src/github/issues.ts` |
| US-21 | TS-03 | `src/rules/`, `tests/rules.test.ts` |
| US-27 | TS-13 | `README.md` |


---

# Partie 3 — Lot 2 (30/11/2026)

## Ce qui change pour l'utilisateur

| Fonction | Comportement | Condition |
|---|---|---|
| Issues de dépendances regroupées | Une issue par `paquet@version` : toutes ses failles et la version qui les corrige toutes | Toujours |
| Fermeture automatique | Une issue est fermée quand le problème disparaît, avec la mention « ignoré » s'il est passé dans `.secu-echo.yml` | Push sur la branche par défaut |
| Garde-fous de fermeture | Jamais pour un **secret**, qui reste compromis tant qu'il n'est pas révoqué ; jamais pour une famille dont le contrôle est **partiel** | — |
| Nouvelles règles de workflows | `SE-WF-PR-TARGET-CHECKOUT` (critique), `SE-WF-EXPRESSION-INJECTION` (élevé) | Toujours |
| Réglages du dépôt | Règles de branche (rulesets) toujours lues ; protection classique, Dependabot, secret scanning et push protection lus avec le jeton | `check-settings` |
| PR de correction | Une PR workflows et une PR par dépendance directe (5 au maximum) | `admin-token` + push sur la branche par défaut |
| Veille → règles | Chaque mardi à 13 h 54, une PR de règles et une ligne « Secu-Echo » dans la section Sécurité du Dojo | Tâche planifiée |

### FAQ du lot 2

**Pourquoi ne pas avoir reçu de PR de correction ?**
Il faut le secret `SECU_ECHO_TOKEN`, transmis via `admin-token`. Le résumé de l'analyse l'indique dans la section « Corrections automatiques ». Les PR ne sont ouvertes que lors d'un push sur la branche par défaut.

**Une PR de montée de version touche une version majeure (par exemple `next` 14 → 15).**
La PR le signale par « ⚠️ Changement de version majeure ». Relisez les notes de version avant de fusionner. Si `npm install` échoue, à cause d'un conflit de dépendances pair par exemple, aucune PR n'est ouverte et la raison est donnée dans le résumé.

**J'ai révoqué un secret : l'issue reste ouverte.**
C'est voulu. Fermez-la vous-même : Secu-Echo ne peut pas savoir que la révocation a été faite.

## Documentation technique du lot 2

| Module | Rôle |
|---|---|
| `src/github/issues.ts` | `toIssueUnits` regroupe les problèmes. Le marqueur caché `fingerprint=… family=…` permet la fermeture ; les issues de la version MVP, sans famille, sont reconnues à leur contenu. |
| `src/scanners/settings.ts` | `SettingsApi`, avec un adaptateur fondé sur `octokit.request`. Sans jeton administrateur, la protection classique n'est pas lue, car l'API peut répondre 404 même pour une branche protégée. |
| `src/github/fixes.ts` | `planWorkflowFixes` (modifications ligne par ligne, du bas vers le haut), `planDependencyFixes`, `bumpPomVersion`, `dependencyChanges` (npm `--package-lock-only --ignore-scripts`, fichiers restaurés ensuite), `openFixPullRequests`. |
| `src/rules/engine.ts` | Détecteurs `workflow-pr-target` et `workflow-expression-injection`. La ligne exacte est calculée depuis la position dans le fichier YAML. |
| `PartialCheck.family` | Relie un contrôle partiel à une famille, pour bloquer les fermetures automatiques de cette famille. |

**Points de vigilance**
- **Dépendances corrigées :** seules les dépendances directes le sont. Pour une dépendance transitive, comme `tinypool` sur Voxtrait, la PR n'est pas possible et le résumé l'explique.
- **Monorepo :** si une même dépendance est vulnérable dans plusieurs lockfiles, la branche de correction est commune et seule la première PR est ouverte.
- **Fichiers de workflows :** ils ne peuvent être modifiés qu'avec un jeton qui a le droit `workflow`. Le `GITHUB_TOKEN` est toujours refusé par GitHub.
- **Tâche planifiée du mardi :** elle ne modifie que `rules/` et dépend de `data/latest.json`, écrit le matin. Si la veille du matin échoue, elle n'invente rien et le notifie.

**Non vérifié en réel :** les PR de correction et le contrôle complet des réglages, faute de jeton `SECU_ECHO_TOKEN` configuré. Ils sont couverts par 16 tests avec l'API simulée. La fermeture automatique et le regroupement des issues ont été vérifiés en réel sur Secu-Echo (issues n° 1 à 3 fermées, n° 4 à 6 créées).


---

# Partie 4 — Stories « Could » (30/11/2026)

| Story | Ce qui est livré | Où |
|---|---|---|
| US-24 PR `.gitignore` | PR `secu-echo/fix-gitignore` qui ajoute au `.gitignore` racine les fichiers `.env` **encore versionnés** et **pas déjà ignorés** (vérifié avec `git check-ignore --no-index`). Le corps de la PR rappelle `git rm --cached` et la révocation. Il faut `admin-token`, comme pour les autres PR de correction. Un `.env` ignoré dans `.secu-echo.yml` (cas de `.env.test` sur Voxtrait) ne reçoit pas de PR. | `src/github/fixes.ts` (`planGitignoreFix`) |
| US-28 Guide de contribution | `CONTRIBUTING.md`, modèle de PR, `npm run new-rule -- <famille> <nom>` (squelette dont les cas « À compléter » échouent volontairement), `npm run test:rules` | racine, `.github/`, `scripts/new-rule.mjs` |
| US-29 Rapport HTML | `report.html` dans l'artefact : un seul fichier sans script ni ressource externe, imprimable, avec tout le contenu échappé (testé contre l'injection HTML) | `src/report/html.ts` |

Le test anti-fuite couvre désormais aussi le rapport HTML.


## Évolution du 02/12/2026 — risques de la veille « Sécurité informatique »

Source : section « Sécurité informatique » de la veille du 01/12/2026 (Dojo quotidien).

| Risque de la veille | Réponse de Secu-Echo |
|---|---|
| Spring : 90 CVE corrigées dont 5 critiques (Boot, Security, Framework) | Déjà couvert par OSV pour Maven. Nouveau : Spring Boot < 4.0 signalé comme hors support open source (`SE-DEP-MAVEN-SUPPORT-ENDED`). |
| Paquets npm piégés | `SE-DEP-MALWARE` : toujours critique, consigne de compromission et de renouvellement des secrets. Règle `SE-WF-NPM-INSTALL` : `npm ci` plutôt que `npm install`. |
| Java4Shell (CVE-2026-114938) | `SE-WF-JAVA-RUNTIME-VULNERABLE` : JDK épinglé 17.0.0–17.0.20, 21.0.0–21.0.12, 25.0.0–25.0.4 ou 27.0.0 dans `setup-java`. |
| Optimizely et scripts tiers compromis | `SE-SAST-WEB-SCRIPT-NO-SRI` : script externe sans `integrity`. |
| OpenSSL (versions 1.1.1 à 4.1) | `SE-DOCKER-OLD-BASE-IMAGE` (OpenSSL 1.1.1 fin de support) et `SE-DOCKER-LATEST-TAG`. |
| Cacti (injection SQL exploitée) | Hors périmètre : logiciel de supervision installé sur un serveur, pas du contenu de dépôt. |

**Points de vigilance**
- `SE-DEP-MALWARE` repose sur les avis d'OSV : un paquet piégé qui n'a pas encore d'avis n'est pas détecté.
- Les règles de version (JDK, images de base, support de Spring Boot) vieillissent : la tâche hebdomadaire de veille doit les remettre à jour.
- `SE-SAST-WEB-SCRIPT-NO-SRI` ne voit que les balises `<script>` écrites sur une seule ligne.
