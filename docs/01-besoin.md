# 01 — Synthèse du besoin : Secu-Echo

> Statut : **validé le 30/11/2026**. Les hypothèses ont été acceptées par l'utilisateur (elles restent marquées **[Hypothèse]** pour la traçabilité).

## Synthèse du besoin

### Contexte
Ali développe plusieurs projets publiés sur son compte GitHub **Prim-Spowa** (Angular, Spring Boot, TypeScript…). Il n'a aujourd'hui aucun contrôle automatique de la sécurité de ces dépôts. Secu-Echo est un nouvel outil, hébergé dans le dépôt **Prim-Spowa/Secu-Echo** (vide au 30/11/2026), publié en **open source**.

### Objectif métier
Détecter automatiquement, à chaque modification, les problèmes de sécurité de tous les dépôts du compte, les signaler clairement et corriger automatiquement ce qui peut l'être sans risque.

### Utilisateurs cibles
- **Ali**, propriétaire des dépôts Prim-Spowa (utilisateur principal).
- **Tout développeur** qui installe l'outil open source sur ses propres dépôts.

### Fonctionnalités attendues
1. **Forme :** une **GitHub Action** réutilisable, déclenchée **à chaque push** (et sur les pull requests **[Hypothèse]**).
2. **Couverture :** **tous les dépôts** du compte Prim-Spowa. **[Hypothèse]** Chaque dépôt appelle l'action depuis son propre workflow, et un outil d'installation ouvre dans chaque dépôt une PR qui ajoute ce workflow.
3. **Contrôles :**
   - a. Secrets exposés (clés API, mots de passe, fichiers `.env`…), y compris dans l'historique git
   - b. Dépendances avec failles connues (npm, Maven…)
   - c. Réglages du dépôt GitHub (protection de branche, Dependabot, secret scanning, visibilité…)
   - d. Analyse du code (injections, XSS, mauvaises pratiques — SAST)
   - e. Workflows GitHub Actions risqués (permissions trop larges, actions non épinglées…)
4. **Restitution :**
   - rapport (Markdown/HTML) avec une note de sécurité ;
   - création d'issues GitHub ;
   - PR de correction automatique.
5. **Moteur d'analyse :** **règles de détection propres à Secu-Echo** (pas d'orchestration de Gitleaks, Semgrep, etc.).
6. **Mise à jour des règles :** une **tâche planifiée hebdomadaire** alimente les règles. **[Hypothèse]** Elle fait une veille sécurité, propose les règles nouvelles ou modifiées sous forme de PR sur Secu-Echo, et publie un résumé dans l'artefact « Dojo quotidien ».

### Contraintes
- **Open source et public :** le code, la documentation et les règles sont publics.
- **Exécution dans GitHub Actions :** temps d'exécution raisonnable à chaque push, et aucune infrastructure à héberger.
- **Droits GitHub :** le jeton fourni par défaut dans les Actions (`GITHUB_TOKEN`) ne permet pas de lire certains réglages du dépôt, comme la protection de branche. **[Hypothèse]** Le contrôle (c) demande donc un jeton personnel optionnel stocké en secret ; sans ce jeton, il est partiel et le rapport le signale.
- **Données de vulnérabilités :** des règles « maison » ne peuvent pas remplacer une base de failles connues. **[Hypothèse]** Le contrôle (b) interroge la base publique **OSV.dev** (des données, pas un outil d'analyse tiers).
- **Langages couverts au départ** **[Hypothèse]** : ceux des projets d'Ali (TypeScript/JavaScript/Angular, Java/Spring Boot), extensibles ensuite.
- **Confidentialité des résultats :** sur un dépôt public, les journaux d'Actions et les issues sont visibles par tous. **[Hypothèse]**
  - La valeur d'un secret n'est jamais affichée (seuls le type, le fichier et la ligne apparaissent).
  - Les problèmes sensibles ne font pas l'objet d'une issue publique détaillée (voir question A).
- **Corrections automatiques :** **[Hypothèse]** elles sont limitées à ce qui est sûr.
  - Montée de version d'une dépendance vulnérable, épinglage des actions par SHA, réduction des permissions des workflows, ajout d'entrées au `.gitignore`.
  - Un secret n'est jamais « corrigé » par une PR, car il faut le révoquer : Secu-Echo ouvre une issue avec la procédure.
  - Les réglages du dépôt ne se corrigent pas par une PR.
- Délais et budget : non précisés.

### Périmètre exclu
- Application web ou de bureau, tableau de bord hébergé.
- Analyse de dépôts hors du compte de l'utilisateur de l'action (pas de scan de dépôts tiers arbitraires).
- **[Hypothèse]** Révocation automatique des secrets auprès des fournisseurs (AWS, Google…).
- **[Hypothèse]** Analyse dynamique (tests d'intrusion sur une application en cours d'exécution).

### Critères de succès — **[Hypothèse]**, à valider
- Un secret factice placé dans un dépôt de test est détecté au push suivant, sans que sa valeur apparaisse dans les journaux.
- Une dépendance volontairement vulnérable est signalée et une PR de montée de version est ouverte.
- Un workflow avec `permissions: write-all` ou une action non épinglée est signalé et corrigé par une PR.
- Une analyse prend moins de 3 minutes sur un dépôt de taille moyenne.
- L'action s'installe sur un nouveau dépôt en moins de 5 minutes, en suivant le README.
- La tâche hebdomadaire produit au moins une PR de règles ou un rapport « rien de nouveau » chaque semaine.

## Décisions complémentaires (30/11/2026)
- **A. Signalement des problèmes sensibles sur un dépôt public :** Secu-Echo ouvre une issue publique **sans aucun détail** (« problème critique, voir le rapport »). Le détail figure, masqué, dans le rapport.
- **B. Problème critique :** le check **échoue** et bloque la fusion de la PR.
- **C. Tâche hebdomadaire :** confirmée. Elle fait une veille sécurité, propose une PR de règles sur Secu-Echo et publie un résumé dans le Dojo quotidien.
