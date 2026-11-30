# Secu-Echo

**Étape en cours :** 4 — Stack et stories techniques (`docs/04-stories-techniques.md` rédigé, en attente de validation avant code)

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
- MVP validé le 30/11/2026 : 17 stories (US-01 à 08, 11 à 14, 17 à 19, 21, 27, US-03) ; lot 2 : US-09, 10, 15, 20, 22, 23, 25, 26.

## Hypothèses (à valider)

- [Hypothèse] « Secu-Echo » est le nom de l'outil (son propre dépôt), pas le dépôt à analyser.
- [Hypothèse] Les dépôts analysés sont d'abord ceux du compte Prim-Spowa.

## Prochaines actions

- Valider la stack (action TypeScript sur Node 24), l'architecture, le plan TS-01 à TS-13 et les 4 points ouverts.
- Étape 5 : développement.
