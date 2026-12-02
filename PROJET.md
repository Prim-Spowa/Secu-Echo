# Secu-Echo

**Étape en cours :** 7 — **Livré (version 1.0.0, commit 109047e)** : MVP, lot 2 et stories Could (US-24, US-28, US-29) le 30/11/2026. Toutes les user stories sont faites.

## Synthèse de départ (étape 0)

- **Objectif :** un outil qui contrôle un dépôt GitHub du point de vue de la sécurité.
- **Dépôt du projet :** Prim-Spowa/Secu-Echo (existe, vide au 30/11/2026).
- **Utilisateurs cibles :** non précisés.
- **Fonctionnalités évoquées :** « contrôler un dépôt niveau sécurité », sans détail.
- **Contraintes :** aucune exprimée.

## Décisions validées

- Le code et la documentation vivent dans le dépôt Prim-Spowa/Secu-Echo.
- Cible : tous les dépôts du compte Prim-Spowa.
- Forme : GitHub Action, déclenchée à chaque push.
- Contrôles : secrets, dépendances, réglages du dépôt, SAST, workflows.
- Restitution : rapport + note, issues, PR de correction.
- Moteur : règles de détection propres, alimentées par une tâche hebdomadaire (lien avec Dojo quotidien).
- Projet public et open source.
- Étape 1 validée le 30/11/2026, hypothèses de `docs/01-besoin.md` acceptées.
- Problème sensible sur un dépôt public : issue publique sans aucun détail, détail masqué dans le rapport.
- Problème critique : le check échoue et bloque la fusion.
- Tâche hebdo : veille → PR de règles sur Secu-Echo + résumé dans le Dojo quotidien.
- Cahier des charges validé le 30/11/2026 :
  - gravités critique/élevé/moyen/faible (critique = secret exposé ou CVSS ≥ 9) ;
  - historique complet au 1er passage, puis incrémental ;
  - note de A à F ;
  - licence MIT ;
  - forks et dépôts archivés ignorés ;
  - veille le mardi à 14 h ;
  - pas d'échéance imposée.
- Stack validée : action JavaScript TypeScript (node24), Vitest, esbuild ; barème A–F ; issues seulement sur push vers la branche par défaut ; livraison directe sur `main`.
- MVP validé le 30/11/2026 : 17 stories (US-01 à 08, 11 à 14, 17 à 19, 21, 27, US-03) ; lot 2 : US-09, 10, 15, 20, 22, 23, 25, 26.

## Hypothèses (à valider)

- [Hypothèse] « Secu-Echo » est le nom de l'outil (son propre dépôt), pas le dépôt à analyser.
- [Hypothèse] Les dépôts analysés sont d'abord ceux du compte Prim-Spowa.

## Prochaines actions

- Ali : créer le secret `SECU_ECHO_TOKEN` (jeton personnel) sur les dépôts où il veut les PR de correction et le contrôle complet des réglages.
- Ali : décider de fusionner la PR #41 de Voxtrait (issues regroupées désormais : 14 issues — 9 dépendances + 5 workflows — au lieu de 52 problèmes).
- Première exécution de la tâche « Veille sécurité → règles Secu-Echo (mardi) » : 01/12/2026 à 13 h 54.
- Pistes : nouveaux langages SAST (Python, Go), nouveaux écosystèmes de dépendances (pip, Gradle), action publiée sur le GitHub Marketplace.

## Avancement du développement

| Story | État |
|---|---|
| TS-01 Socle, CI | ✅ |
| TS-02 Finding, masquage, configuration | ✅ |
| TS-03 Moteur de règles | ✅ (25 règles) |
| TS-04 Secrets arbre actuel | ✅ |
| TS-05 Secrets historique (incrémental) | ✅ vérifié sur un vrai runner |
| TS-06 npm + OSV | ✅ vérifié sur un vrai runner (3 issues ouvertes sur Secu-Echo) |
| TS-07 Maven | ✅ (mvn non testé en réel : pas de projet Maven ici) |
| TS-08 Workflows | ✅ |
| TS-09 SAST TS + Java | ✅ |
| TS-10 Rapport, note, statut | ✅ |
| TS-11 Issues | ✅ vérifié sur un vrai runner |
| TS-12 Outil d'installation | ✅ (testé avec API simulée) |
| TS-13 Orchestration, auto-analyse, README | ✅ (démo bac à sable en attente) |

Tests : 147, couverture 94 %. CI verte.

## Démonstration (30/11/2026) — Voxtrait, PR #41

- **Premier passage :** 3 faux positifs critiques sur des URL PostgreSQL locales (`fandub:fandub@localhost`, docker-compose et service de CI). La règle a été corrigée : les bases locales sont ignorées.
- **`.env.test`** est versionné volontairement (ST 11.3) ; il est ignoré par `.secu-echo.yml`, avec sa justification.
- **Résultat final : note F**, check en échec, ce qui est un vrai positif. 52 problèmes :
  - 6 critiques : `next@14.2.35` (3 failles d'exécution de code à distance), `tinypool@1.1.1` (2), `vitest@2.1.9` (1) ;
  - 14 élevés ;
  - 29 moyens, dont 5 sur les workflows (permissions absentes, 4 actions non épinglées) ;
  - 3 faibles.
- **Constat pour le lot 2 :** une issue par faille donne trop d'issues. Il faut regrouper par paquet (une issue par dépendance, avec toutes ses failles).
- **Ajout :** le rapport est aussi affiché dans le journal de l'action.

## Lot 2 (30/11/2026)

| Story | État |
|---|---|
| TS-14 Issues regroupées par dépendance | ✅ vérifié en réel (Secu-Echo n° 4 à 6) |
| TS-15 Fermeture automatique | ✅ vérifié en réel (Secu-Echo n° 1 à 3 fermées) |
| TS-16 `pull_request_target` et injection d'expressions | ✅ |
| TS-17 Réglages du dépôt | ✅ mode partiel vérifié en réel ; mode complet testé avec l'API simulée |
| TS-18 PR de correction des workflows | ✅ testé avec l'API simulée (jeton requis pour le réel) |
| TS-19 PR de montée de version | ✅ testé avec l'API simulée (jeton requis pour le réel) |
| TS-20 Tâche planifiée du mardi 13 h 54 | ✅ créée (`trig_01P1FzwLidVQuXJFA7yF5eXU`), s'appuie sur la « Veille du mardi » de 7 h 17 |

Tests : 174, couverture 93 %. Règles : 27.

## Stories « Could » (30/11/2026)

| Story | État |
|---|---|
| US-24 PR .gitignore | ✅ testé avec l'API simulée (jeton requis pour le réel) |
| US-28 Guide de contribution | ✅ CONTRIBUTING.md, modèle de PR, `npm run new-rule` |
| US-29 Rapport HTML | ✅ dans l'artefact, test anti-fuite et anti-injection |

Version 1.0.0 : la session ne peut ni pousser de tag ni créer de release. **À faire par Ali** : créer la release `v1.0.0` sur le commit `109047e` (notes dans CHANGELOG.md).

## Release v1.0.0 et déploiement (01/12/2026)
- Release `v1.0.0` publiée (commit `e6f4d69`). Secu-Echo est installé sur Voxtrait et sur les 9 autres dépôts d'Ali via des PR d'installation, toutes fusionnées. `SECU_ECHO_TOKEN` est en place dans chaque dépôt.

## Évolution du 02/12/2026 — veille « Sécurité informatique »
- Demande d'Ali : couvrir les risques de la section « Sécurité informatique » du Dojo quotidien (veille du 01/12).
- Livré (non publié, voir CHANGELOG « Non publié ») : paquets malveillants, Spring Boot hors support, `npm install` en CI, JDK vulnérable, scripts externes sans SRI, images Docker anciennes et `latest`. Détail dans `docs/06-documentation.md`.
- Hors périmètre : Cacti (logiciel de serveur). 217 tests, couverture ≈ 93 %.
- **À faire par Ali** : créer une release (par exemple `v1.1.0`) pour que les 10 dépôts puissent épingler la nouvelle version. Les workflows installés pointent encore sur `v1.0.0`.
