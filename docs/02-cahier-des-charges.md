# 02 — Cahier des charges : Secu-Echo

> Source : `docs/01-besoin.md` (validé le 30/11/2026).
> Statut : **validé le 30/11/2026**.
> Les éléments absents de la synthèse sont notés **« À préciser »**.

---

## 1. Contexte et enjeux

Ali Guicheri publie plusieurs projets sur son compte GitHub **Prim-Spowa** (Angular, Spring Boot, TypeScript…). Rien ne vérifie aujourd'hui automatiquement la sécurité de ces dépôts. Une clé API commitée par erreur, une dépendance vulnérable ou un workflow mal configuré peuvent donc passer inaperçus.

**Secu-Echo** est un outil open source qui contrôle la sécurité des dépôts GitHub à chaque modification. Il est hébergé dans le dépôt public **Prim-Spowa/Secu-Echo**.

**Enjeux :**
- **Détecter tôt :** chaque push est contrôlé, avant que le problème n'arrive sur la branche principale.
- **Ne pas aggraver le problème :** les dépôts étant publics, l'outil ne doit jamais exposer lui-même un secret ou le détail d'une faille.
- **Rester à jour :** les règles de détection évoluent chaque semaine grâce à une veille sécurité.

## 2. Objectifs du projet

| # | Objectif | Indicateur |
|---|----------|------------|
| O1 | Contrôler automatiquement chaque push sur tous les dépôts Prim-Spowa | 100 % des dépôts du compte ont le workflow Secu-Echo actif |
| O2 | Détecter les 5 familles de problèmes (secrets, dépendances, réglages, code, workflows) | Chaque famille détecte au moins le cas de test de référence (§ 8) |
| O3 | Ne jamais divulguer d'information sensible | 0 valeur de secret dans les journaux, issues, rapports ou PR |
| O4 | Corriger automatiquement ce qui est sûr | Une PR de correction est ouverte pour chaque problème « corrigeable » (§ 4.10) |
| O5 | Bloquer les problèmes critiques | Le check échoue quand il y a au moins un problème critique |
| O6 | Maintenir les règles à jour | Une exécution hebdomadaire de la veille, avec une PR de règles ou un rapport « rien de nouveau » |
| O7 | Rester rapide | Analyse de moins de 3 minutes sur un dépôt de taille moyenne |

## 3. Périmètre fonctionnel

### 3.1 Inclus
- Une GitHub Action réutilisable, déclenchée sur les push et les pull requests.
- Un outil d'installation qui ajoute le workflow à tous les dépôts du compte, en ouvrant une PR dans chacun.
- Cinq familles de contrôles : secrets (y compris l'historique git), dépendances, réglages du dépôt, analyse statique du code (SAST) et workflows GitHub Actions.
- Un moteur de règles de détection propre à Secu-Echo.
- Un rapport avec une note de sécurité, des issues GitHub et des PR de correction automatique.
- Le blocage de la fusion en cas de problème critique.
- Une tâche planifiée hebdomadaire de veille, qui ouvre une PR de règles et publie un résumé dans le Dojo quotidien.
- La documentation open source : README, guide d'installation et guide d'écriture de règles.

### 3.2 Exclu
- Une application web ou de bureau, ou un tableau de bord hébergé.
- Le scan de dépôts tiers qui n'appartiennent pas à l'utilisateur de l'action.
- La révocation automatique des secrets chez les fournisseurs (AWS, Google…).
- L'analyse dynamique (tests d'intrusion sur une application en cours d'exécution).
- L'orchestration d'outils d'analyse tiers (Gitleaks, Semgrep, Trivy…).
- La correction automatique des réglages du dépôt.

## 4. Description détaillée des fonctionnalités

### 4.1 Déclenchement (GitHub Action)
- L'action est appelée depuis un workflow du dépôt contrôlé, à chaque **push** et à chaque **pull request**.
- Elle analyse le contenu du dépôt au commit concerné.
- Elle se configure par un fichier optionnel placé dans le dépôt contrôlé. Ce fichier permet notamment d'exclure des chemins et d'ignorer un problème identifié en le justifiant. *Format : à préciser à l'étape technique.*

### 4.2 Installation sur tous les dépôts
- Un outil liste les dépôts du compte et ouvre, dans chaque dépôt qui n'a pas encore le workflow Secu-Echo, une PR qui l'ajoute.
- Ali reste maître de la fusion de ces PR.
- Les dépôts archivés sont ignorés. Les forks sont également ignorés.

### 4.3 Contrôle des secrets
- Il détecte les clés API, jetons, mots de passe, clés privées et fichiers sensibles (`.env`, etc.) présents dans le code.
- Il analyse aussi l'**historique git** : un secret supprimé dans un commit ultérieur reste exposé.
- Le résultat indique le **type** de secret, le **fichier**, la **ligne** et le **commit**. La **valeur n'est jamais affichée**.
- Profondeur d'historique : **tout l'historique au premier passage**, puis **seulement les nouveaux commits** à chaque push.

### 4.4 Contrôle des dépendances
- Il lit les fichiers de dépendances des écosystèmes couverts : npm (`package.json` et lockfile) et Maven (`pom.xml`).
- Il compare les versions utilisées aux failles connues de la base publique **OSV.dev**.
- Le résultat indique la dépendance, la version, la faille, sa gravité et la version corrigée quand elle existe.

### 4.5 Contrôle des réglages du dépôt
- Il vérifie notamment : la protection de la branche principale, l'activation de Dependabot, l'activation du secret scanning et la visibilité du dépôt.
- Il nécessite un **jeton personnel optionnel**, fourni comme secret du dépôt. Sans ce jeton, le contrôle est partiel et le rapport l'indique explicitement.

### 4.6 Analyse statique du code (SAST)
- Règles propres à Secu-Echo pour **TypeScript/JavaScript (Angular)** et **Java (Spring Boot)**.
- Exemples de catégories : injections (SQL, commandes), XSS, désactivation de protections (CSRF, vérification TLS), cryptographie faible.
- La liste initiale des règles est **à préciser** à l'étape des user stories.

### 4.7 Contrôle des workflows GitHub Actions
- Il détecte les permissions trop larges (`write-all`, aucune restriction), les actions tierces non épinglées par SHA et les déclencheurs risqués (`pull_request_target` combiné à un checkout du code de la PR).
- Il détecte aussi l'injection d'expressions non fiables dans les commandes `run`.

### 4.8 Moteur de règles
- Les règles sont décrites dans des fichiers déclaratifs versionnés dans le dépôt Secu-Echo. Chaque règle a un identifiant, une famille, une gravité, un motif de détection, un message, une recommandation et, le cas échéant, une correction automatique.
- On peut ajouter une règle sans modifier le moteur.
- Chaque règle s'accompagne d'au moins un cas de test positif et d'un cas de test négatif.

### 4.9 Rapport et note de sécurité
- Un rapport est produit à chaque analyse :
  - dans le résumé de l'exécution GitHub Actions ;
  - en fichier Markdown/HTML téléchargeable.
- Il contient une **note de sécurité** globale du dépôt et la liste des problèmes classés par gravité. Note sous forme de **lettre de A à F**, calculée à partir du nombre et de la gravité des problèmes. *Barème exact : à préciser à l'étape technique.*
- Les informations sensibles y sont **masquées**, conformément au § 5.3.

### 4.10 Issues et PR de correction
- **Issues :**
  - Une issue est ouverte par problème nouveau, sans doublon d'une analyse à l'autre. Elle est fermée automatiquement quand le problème disparaît. *Comportement exact : à préciser.*
  - Pour un **problème sensible** (secret, faille exploitable), l'issue ne contient **aucun détail** (« problème critique détecté, voir le rapport »).
  - Pour un **secret**, l'issue rappelle la procédure : révoquer le secret, en générer un nouveau, puis nettoyer l'historique si nécessaire.
- **PR de correction automatique**, limitées aux corrections sûres :
  - montée de version d'une dépendance vulnérable ;
  - épinglage des actions par SHA ;
  - réduction des permissions des workflows ;
  - ajout d'entrées au `.gitignore`.
- **Jamais de PR** pour un secret (il doit être révoqué) ni pour un réglage du dépôt.

### 4.11 Statut du check
- Le check **échoue** dès qu'il y a au moins un problème de gravité **critique**. Associé à une protection de branche, il bloque alors la fusion de la PR.
- Les autres gravités ne font pas échouer le check.
- Niveaux de gravité : **critique, élevé, moyen, faible**.
- Sont **critiques** un secret exposé et une dépendance avec une faille de score CVSS supérieur ou égal à 9. Chaque règle déclare sa gravité.

### 4.12 Veille hebdomadaire et mise à jour des règles
- Une **tâche planifiée hebdomadaire** effectue une veille sécurité : nouvelles failles, nouveaux formats de secrets, nouvelles techniques d'attaque sur les écosystèmes couverts.
- Elle ouvre une **PR sur Secu-Echo** avec les règles nouvelles ou modifiées et leurs cas de test. Ali relit la PR et la fusionne.
- Elle publie un **résumé de la veille dans l'artefact « Dojo quotidien »**.
- Exécution : **chaque mardi après-midi** (14 h, heure de Paris).

## 5. Contraintes

### 5.1 Techniques
- Exécution dans GitHub Actions, sur les runners hébergés par GitHub, sans infrastructure à héberger.
- Écosystèmes couverts au départ : TypeScript/JavaScript (Angular, npm) et Java (Spring Boot, Maven). L'outil doit pouvoir en accueillir d'autres.
- Données de vulnérabilités : base publique OSV.dev.
- Droits : le jeton par défaut des Actions (`GITHUB_TOKEN`) suffit pour les issues et les PR, à condition de déclarer les permissions nécessaires. Un jeton personnel optionnel est nécessaire pour lire les réglages protégés du dépôt.
- Stack technique : **à choisir à l'étape 4**.

### 5.2 Réglementaires et licence
- Projet **open source** sous licence **MIT**.
- Pas de traitement de données personnelles identifié au-delà des métadonnées GitHub.

### 5.3 Sécurité de l'outil lui-même
- **Aucune valeur de secret** ne doit apparaître dans les journaux, rapports, issues, PR ou artefacts.
- Les issues publiques ne contiennent aucun détail exploitable pour les problèmes sensibles.
- Le workflow de Secu-Echo applique ses propres règles : permissions minimales et actions épinglées.
- Les PR ouvertes par Secu-Echo ne doivent pas provoquer de boucle d'analyse ou de correction.

## 6. Délais et jalons

- Échéance globale : **aucune date imposée**. Le projet avance étape par étape.
- Jalons proposés, qui suivent le pipeline du projet :

| Jalon | Contenu |
|-------|---------|
| J1 | Cahier des charges validé |
| J2 | User stories et périmètre MVP validés |
| J3 | Stack, architecture et plan de développement validés |
| J4 | MVP fonctionnel et démontré sur un dépôt de test |
| J5 | Documentation et livraison |
| J6 | Tâche hebdomadaire de veille opérationnelle |

## 7. Parties prenantes et rôles

| Partie prenante | Rôle |
|-----------------|------|
| Ali Guicheri | Porteur du projet, propriétaire des dépôts Prim-Spowa, valide chaque étape, relit et fusionne les PR (installation, corrections, règles) |
| Utilisateurs open source | Installent l'action sur leurs propres dépôts |
| Contributeurs open source | Proposent des règles ou des corrections. Modalités de contribution : **à préciser** |
| Tâche planifiée hebdomadaire | Propose les mises à jour des règles et alimente le Dojo quotidien |

## 8. Critères de réception

1. Un **secret factice** placé dans un dépôt de test est détecté au push suivant, y compris après sa suppression dans un commit ultérieur (historique). Sa valeur n'apparaît nulle part.
2. Une **dépendance volontairement vulnérable** est signalée et une PR de montée de version est ouverte.
3. Un workflow avec `permissions: write-all` ou une **action non épinglée** est signalé, et une PR de correction est ouverte.
4. Un **motif d'injection** de référence en TypeScript et en Java est détecté par le SAST.
5. Sans jeton personnel, le rapport indique clairement que le contrôle des réglages est **partiel**. Avec le jeton, une branche non protégée est signalée.
6. Un problème critique fait **échouer le check**. Sans problème critique, le check passe.
7. Pour un problème sensible, l'**issue publique ne contient aucun détail**.
8. L'analyse dure **moins de 3 minutes** sur un dépôt de taille moyenne (taille de référence **à préciser**).
9. Un nouveau dépôt peut être équipé en **moins de 5 minutes** en suivant le README, ou par l'outil d'installation.
10. La tâche hebdomadaire produit chaque semaine une **PR de règles** ou un rapport « rien de nouveau », et un **résumé dans le Dojo quotidien**.

## 9. Risques identifiés

| Risque | Impact | Piste de mitigation |
|--------|--------|---------------------|
| Faux positifs nombreux avec des règles maison | Lassitude, check ignoré | Cas de tests négatifs obligatoires par règle, mécanisme d'exclusion justifiée |
| Couverture SAST plus faible que des outils matures | Failles non détectées | Périmètre de langages restreint au départ, enrichissement hebdomadaire |
| Divulgation via les journaux publics d'Actions | Fuite d'un secret ou d'une faille | Masquage systématique, tests dédiés (critère 1 et critère 7) |
| Analyse de l'historique trop lente | Dépassement de l'objectif O7 | Historique complet au premier passage puis analyse incrémentale (décidé) |
| Boucle de PR (Secu-Echo analyse ses propres PR de correction) | Bruit, consommation de minutes d'Actions | Détection des branches et PR ouvertes par Secu-Echo |
| Quotas des API GitHub et OSV.dev | Analyse incomplète | Mise en cache, regroupement des requêtes, gestion des erreurs avec rapport « partiel » |
| Règles erronées proposées par la veille hebdomadaire | Régressions de détection | Relecture humaine obligatoire de la PR, tests automatiques des règles en CI |
| Jeton personnel stocké en secret | Compromission en cas de fuite | Jeton optionnel, droits minimaux (lecture) documentés |
