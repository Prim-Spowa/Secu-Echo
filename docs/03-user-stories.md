# 03 — User stories : Secu-Echo

> Source : `docs/02-cahier-des-charges.md` (validé le 30/11/2026).
> Statut : MVP livré le 30/11/2026 ; **lot 2 livré le 30/11/2026** (US-09, 10, 15, 20, 22, 23, 25, 26) ; **stories Could livrées le 30/11/2026** (US-24, 28, 29).

**Rôles**
- **Propriétaire** : la personne qui possède les dépôts contrôlés (Ali, ou tout utilisateur open source).
- **Contributeur** : la personne qui pousse du code ou ouvre une PR sur un dépôt contrôlé.
- **Mainteneur** : la personne qui maintient Secu-Echo et ses règles (Ali).

**Priorités (MoSCoW)** : Must = indispensable · Should = important · Could = confort · Won't = hors périmètre pour cette version.

---

## Epic 1 — Mise en place

### US-01 · Contrôle automatique à chaque push et PR — **Must**
**En tant que** propriétaire
**Je veux** que la sécurité de mon dépôt soit contrôlée à chaque push et à chaque pull request
**Afin de** détecter un problème avant qu'il n'arrive sur la branche principale

```gherkin
Étant donné un dépôt où le workflow Secu-Echo est installé
Quand un contributeur pousse un commit
Alors une analyse Secu-Echo démarre automatiquement sur ce commit

Étant donné un dépôt où le workflow Secu-Echo est installé
Quand une pull request est ouverte ou mise à jour
Alors une analyse Secu-Echo démarre et son résultat apparaît dans les checks de la PR
```
Dépendances : aucune.

### US-02 · Configuration par dépôt — **Must**
**En tant que** propriétaire
**Je veux** pouvoir exclure des chemins et ignorer un problème précis en le justifiant
**Afin de** supprimer les faux positifs sans désactiver tout l'outil

```gherkin
Étant donné un fichier de configuration qui exclut le dossier "test/fixtures"
Quand l'analyse s'exécute
Alors aucun problème n'est signalé dans "test/fixtures"

Étant donné un problème ignoré dans la configuration avec une justification
Quand l'analyse s'exécute
Alors ce problème n'apparaît plus parmi les problèmes actifs
Et le rapport le liste dans une section « ignorés » avec sa justification

Étant donné un problème ignoré sans justification
Quand l'analyse s'exécute
Alors la configuration est refusée et le rapport l'indique
```
Dépendances : US-01.

### US-03 · Installation sur tous mes dépôts — **Should**
**En tant que** propriétaire
**Je veux** équiper en une seule opération tous mes dépôts du workflow Secu-Echo
**Afin de** ne pas avoir à l'installer à la main dépôt par dépôt

```gherkin
Étant donné un compte avec 10 dépôts dont 2 archivés, 1 fork et 1 déjà équipé
Quand je lance l'installation
Alors une PR d'ajout du workflow est ouverte dans les 6 dépôts restants
Et aucun dépôt archivé, fork ou déjà équipé ne reçoit de PR
Et un récapitulatif liste les dépôts traités et les dépôts ignorés, avec la raison

Étant donné que je relance l'installation
Quand une PR d'installation est déjà ouverte dans un dépôt
Alors aucune nouvelle PR n'est créée pour ce dépôt
```
Dépendances : US-01.

---

## Epic 2 — Secrets

### US-04 · Détecter les secrets dans le code actuel — **Must**
**En tant que** propriétaire
**Je veux** être alerté si un secret (clé API, jeton, mot de passe, clé privée, fichier `.env`) est présent dans mon dépôt
**Afin de** le révoquer avant qu'il ne soit exploité

```gherkin
Étant donné un fichier contenant une clé d'API factice au format AWS
Quand l'analyse s'exécute
Alors un problème de gravité « critique » est signalé
Et il indique le type de secret, le fichier et la ligne

Étant donné un fichier ".env" versionné
Quand l'analyse s'exécute
Alors un problème est signalé pour ce fichier

Étant donné une chaîne qui ressemble à un secret mais qui est un exemple documenté (ex. "AKIAIOSFODNN7EXAMPLE")
Quand l'analyse s'exécute
Alors aucun problème n'est signalé
```
Dépendances : US-01, US-21.

### US-05 · Détecter les secrets dans l'historique git — **Must**
**En tant que** propriétaire
**Je veux** être alerté si un secret a été commité puis supprimé
**Afin de** savoir qu'il reste exposé dans l'historique et qu'il doit être révoqué

```gherkin
Étant donné un secret ajouté au commit A puis supprimé au commit B
Quand la première analyse du dépôt s'exécute
Alors le secret est signalé avec le commit A où il est apparu

Étant donné un dépôt déjà analysé une première fois
Quand un nouveau push arrive
Alors seuls les nouveaux commits sont analysés pour l'historique
```
Dépendances : US-04.

### US-06 · Ne jamais afficher la valeur d'un secret — **Must**
**En tant que** propriétaire d'un dépôt public
**Je veux** que la valeur d'un secret détecté n'apparaisse nulle part
**Afin que** Secu-Echo n'aggrave pas la fuite

```gherkin
Étant donné un secret factice détecté
Quand l'analyse se termine
Alors sa valeur n'apparaît ni dans les journaux, ni dans le rapport, ni dans une issue, ni dans une PR
Et seuls le type, le fichier, la ligne et le commit sont affichés
```
Dépendances : US-04.

---

## Epic 3 — Dépendances

### US-07 · Dépendances npm vulnérables — **Must**
**En tant que** propriétaire d'un projet Angular ou Node
**Je veux** savoir si mes dépendances npm ont des failles connues
**Afin de** les mettre à jour

```gherkin
Étant donné un projet npm qui utilise une version d'un paquet avec une faille connue
Quand l'analyse s'exécute
Alors le problème indique le paquet, la version, l'identifiant de la faille, sa gravité et la version corrigée si elle existe

Étant donné une faille de score CVSS supérieur ou égal à 9
Quand l'analyse s'exécute
Alors le problème est classé « critique »
```
Dépendances : US-01, US-21.

### US-08 · Dépendances Maven vulnérables — **Must**
**En tant que** propriétaire d'un projet Spring Boot
**Je veux** savoir si mes dépendances Maven ont des failles connues
**Afin de** les mettre à jour

```gherkin
Étant donné un "pom.xml" qui déclare une version vulnérable d'une bibliothèque
Quand l'analyse s'exécute
Alors le problème est signalé avec les mêmes informations que pour npm
```
Dépendances : US-07.

---

## Epic 4 — Réglages du dépôt

### US-09 · Contrôle partiel sans jeton — **Should**
**En tant que** propriétaire
**Je veux** que les réglages lisibles sans droits particuliers soient vérifiés même sans jeton personnel
**Afin d'**avoir une première vue sans configuration supplémentaire

```gherkin
Étant donné un dépôt sans jeton personnel configuré
Quand l'analyse s'exécute
Alors les réglages accessibles sont contrôlés
Et le rapport indique clairement que le contrôle des réglages est « partiel » et explique comment le compléter
```
Dépendances : US-17.

### US-10 · Contrôle complet avec jeton — **Should**
**En tant que** propriétaire
**Je veux** que la protection de branche, Dependabot et le secret scanning soient vérifiés quand je fournis un jeton
**Afin de** m'assurer que mon dépôt est correctement configuré

```gherkin
Étant donné un jeton personnel fourni et une branche principale non protégée
Quand l'analyse s'exécute
Alors un problème « élevé » est signalé pour la protection de branche

Étant donné un jeton fourni et Dependabot désactivé
Quand l'analyse s'exécute
Alors un problème est signalé pour Dependabot
```
Dépendances : US-09.

---

## Epic 5 — Analyse du code (SAST)

### US-11 · Failles courantes en TypeScript/JavaScript — **Should**
**En tant que** propriétaire d'un projet Angular ou Node
**Je veux** être alerté des motifs de code dangereux
**Afin de** corriger les failles avant la mise en production

Règles initiales minimales :
- insertion HTML non échappée (`innerHTML`, `bypassSecurityTrust*`) ;
- `eval` et `new Function` ;
- exécution de commande système construite par concaténation ;
- vérification TLS désactivée ;
- algorithme de hachage faible (MD5, SHA-1) pour des mots de passe.

```gherkin
Étant donné un composant Angular qui appelle "bypassSecurityTrustHtml" sur une donnée externe
Quand l'analyse s'exécute
Alors un problème XSS est signalé avec le fichier, la ligne et une recommandation

Étant donné le même code dans un fichier de test exclu par la configuration
Quand l'analyse s'exécute
Alors aucun problème n'est signalé
```
Dépendances : US-01, US-21.

### US-12 · Failles courantes en Java/Spring Boot — **Should**
**En tant que** propriétaire d'un projet Spring Boot
**Je veux** être alerté des motifs de code dangereux
**Afin de** corriger les failles avant la mise en production

Règles initiales minimales :
- requête SQL construite par concaténation ;
- `Runtime.exec` ou `ProcessBuilder` avec une entrée concaténée ;
- `csrf().disable()` ;
- gestionnaire TLS qui accepte tous les certificats ;
- MD5/SHA-1 pour des mots de passe.

```gherkin
Étant donné une méthode qui exécute "SELECT ... WHERE id = " + paramètre
Quand l'analyse s'exécute
Alors un problème d'injection SQL est signalé avec le fichier, la ligne et une recommandation
```
Dépendances : US-11.

---

## Epic 6 — Workflows GitHub Actions

### US-13 · Permissions trop larges — **Must**
**En tant que** propriétaire
**Je veux** être alerté quand un workflow a des permissions trop larges
**Afin de** limiter les dégâts si une action est compromise

```gherkin
Étant donné un workflow avec "permissions: write-all"
Quand l'analyse s'exécute
Alors un problème « élevé » est signalé

Étant donné un workflow sans aucune déclaration de permissions
Quand l'analyse s'exécute
Alors un problème « moyen » est signalé
```
Dépendances : US-01, US-21.

### US-14 · Actions non épinglées — **Must**
**En tant que** propriétaire
**Je veux** être alerté quand un workflow utilise une action tierce par tag ou par branche plutôt que par SHA
**Afin d'**éviter qu'une modification de l'action n'injecte du code malveillant

```gherkin
Étant donné un workflow qui utilise "un-editeur/une-action@v3"
Quand l'analyse s'exécute
Alors un problème est signalé pour cette étape

Étant donné une action épinglée par SHA complet
Quand l'analyse s'exécute
Alors aucun problème n'est signalé
```
Dépendances : US-13.

### US-15 · Déclencheurs et expressions dangereux — **Should**
**En tant que** propriétaire
**Je veux** être alerté des usages risqués de `pull_request_target` et des expressions non fiables injectées dans les commandes
**Afin d'**empêcher un tiers d'exécuter du code avec les droits de mon dépôt

```gherkin
Étant donné un workflow "pull_request_target" qui récupère le code de la PR
Quand l'analyse s'exécute
Alors un problème « critique » est signalé

Étant donné une commande "run" qui contient "${{ github.event.issue.title }}"
Quand l'analyse s'exécute
Alors un problème d'injection est signalé
```
Dépendances : US-13.

---

## Epic 7 — Restitution

### US-17 · Rapport et note de sécurité — **Must**
**En tant que** propriétaire
**Je veux** un rapport clair avec une note de A à F et la liste des problèmes classés par gravité
**Afin de** savoir en un coup d'œil où en est mon dépôt et quoi corriger en premier

```gherkin
Étant donné une analyse terminée
Quand j'ouvre l'exécution GitHub Actions
Alors le résumé affiche la note, le nombre de problèmes par gravité et la liste détaillée (masquée pour les données sensibles)
Et le rapport est téléchargeable

Étant donné une analyse sans aucun problème
Quand elle se termine
Alors la note est A
```
Dépendances : US-01, US-06.

### US-18 · Bloquer en cas de problème critique — **Must**
**En tant que** propriétaire
**Je veux** que le check échoue dès qu'un problème critique est détecté
**Afin d'**empêcher la fusion d'une PR dangereuse

```gherkin
Étant donné au moins un problème « critique »
Quand l'analyse se termine
Alors le check est en échec

Étant donné uniquement des problèmes « élevé », « moyen » ou « faible »
Quand l'analyse se termine
Alors le check réussit
Et les problèmes sont visibles dans le rapport
```
Dépendances : US-17.

### US-19 · Issues sans détail sensible — **Should**
**En tant que** propriétaire
**Je veux** qu'une issue soit ouverte pour chaque nouveau problème, sans aucun détail quand il est sensible
**Afin de** suivre les corrections sans exposer de faille publiquement

```gherkin
Étant donné un nouveau problème non sensible (ex. action non épinglée)
Quand l'analyse se termine sur la branche principale
Alors une issue est ouverte avec le détail et la recommandation

Étant donné un nouveau problème sensible (secret, faille exploitable)
Quand l'analyse se termine
Alors l'issue indique seulement « problème critique détecté, voir le rapport »
Et, pour un secret, elle rappelle la procédure : révoquer, régénérer, nettoyer l'historique

Étant donné un problème qui a déjà une issue ouverte
Quand une nouvelle analyse le détecte de nouveau
Alors aucune issue en double n'est créée
```
Dépendances : US-17.

### US-20 · Fermeture automatique des issues résolues — **Should**
**En tant que** propriétaire
**Je veux** que l'issue d'un problème disparu se ferme toute seule
**Afin que** la liste des issues reflète l'état réel du dépôt

```gherkin
Étant donné une issue Secu-Echo ouverte pour un problème
Quand une analyse de la branche principale ne détecte plus ce problème
Alors l'issue est fermée avec un commentaire qui l'indique
```
Dépendances : US-19.

---

## Epic 8 — Corrections automatiques

### US-22 · PR de correction des workflows — **Should**
**En tant que** propriétaire
**Je veux** recevoir une PR qui épingle les actions par SHA et réduit les permissions
**Afin de** corriger ces problèmes sans effort

```gherkin
Étant donné un workflow avec une action non épinglée
Quand l'analyse de la branche principale se termine
Alors une PR remplace le tag par le SHA correspondant, avec le tag d'origine en commentaire

Étant donné une PR de correction déjà ouverte pour le même problème
Quand l'analyse se termine
Alors aucune PR en double n'est créée

Étant donné une PR ouverte par Secu-Echo
Quand elle déclenche une analyse
Alors cette analyse n'ouvre ni issue ni PR de correction
```
Dépendances : US-14, US-13.

### US-23 · PR de montée de version des dépendances — **Should**
**En tant que** propriétaire
**Je veux** recevoir une PR qui passe une dépendance vulnérable à la version corrigée
**Afin de** corriger la faille rapidement

```gherkin
Étant donné une dépendance vulnérable avec une version corrigée connue
Quand l'analyse de la branche principale se termine
Alors une PR met à jour la version dans le fichier de dépendances

Étant donné une faille sans version corrigée
Quand l'analyse se termine
Alors aucune PR n'est ouverte et le rapport le précise
```
Dépendances : US-07, US-08.

### US-24 · PR d'ajout au `.gitignore` — **Could**
**En tant que** propriétaire
**Je veux** une PR qui ajoute au `.gitignore` les fichiers sensibles détectés (`.env`…)
**Afin d'**éviter qu'ils soient commités de nouveau

```gherkin
Étant donné un fichier ".env" versionné et absent du ".gitignore"
Quand l'analyse de la branche principale se termine
Alors une PR ajoute ".env" au ".gitignore"
Et la PR rappelle que le fichier doit aussi être retiré du dépôt et ses secrets révoqués
```
Dépendances : US-04.

---

## Epic 9 — Règles et veille

### US-21 · Ajouter une règle sans toucher au moteur — **Must**
**En tant que** mainteneur
**Je veux** décrire une règle de détection dans un fichier déclaratif, avec ses cas de test
**Afin de** faire évoluer la détection rapidement et sans risque

```gherkin
Étant donné une nouvelle règle avec un cas de test positif et un cas négatif
Quand la suite de tests des règles s'exécute
Alors la règle est validée si le positif est détecté et le négatif ne l'est pas

Étant donné une règle sans cas de test ou avec un champ obligatoire manquant
Quand la suite de tests s'exécute
Alors elle échoue avec un message explicite
```
Dépendances : aucune.

### US-25 · Veille hebdomadaire et PR de règles — **Should**
**En tant que** mainteneur
**Je veux** que chaque mardi après-midi une veille sécurité propose des règles nouvelles ou mises à jour
**Afin que** Secu-Echo suive l'évolution des menaces sans effort manuel

```gherkin
Étant donné que nous sommes mardi à 14 h (heure de Paris)
Quand la tâche de veille s'exécute
Alors une PR de règles avec leurs cas de test est ouverte sur Secu-Echo
Ou, si rien de pertinent n'est trouvé, un rapport « rien de nouveau » est produit

Étant donné une PR de règles ouverte par la veille
Quand les tests des règles échouent
Alors la PR l'indique et n'est pas fusionnée automatiquement
```
Dépendances : US-21.

### US-26 · Résumé dans le Dojo quotidien — **Should**
**En tant que** mainteneur
**Je veux** retrouver le résumé de la veille sécurité dans mon Dojo quotidien
**Afin d'**apprendre au fil de l'eau sur la sécurité, avec le reste de mes veilles

```gherkin
Étant donné que la veille hebdomadaire est terminée
Quand j'ouvre le Dojo quotidien
Alors j'y trouve le résumé de la semaine et le lien vers la PR de règles éventuelle
```
Dépendances : US-25.

---

## Epic 10 — Open source

### US-27 · Installation documentée — **Must**
**En tant que** développeur qui découvre Secu-Echo
**Je veux** un README qui explique l'installation en quelques étapes
**Afin d'**équiper mon dépôt en moins de 5 minutes

```gherkin
Étant donné un dépôt vierge et le README de Secu-Echo
Quand je suis les étapes d'installation
Alors une première analyse s'exécute en moins de 5 minutes
```
Dépendances : US-01.

### US-28 · Guide de contribution aux règles — **Could**
**En tant que** contributeur open source
**Je veux** un guide pour proposer une nouvelle règle
**Afin de** contribuer sans connaître le moteur

```gherkin
Étant donné le guide de contribution
Quand je propose une règle avec ses cas de test en suivant le guide
Alors la CI de Secu-Echo valide ou refuse la règle avec un message clair
```
Dépendances : US-21.

### US-29 · Rapport HTML — **Could**
**En tant que** propriétaire
**Je veux** une version HTML du rapport, plus lisible
**Afin de** la partager ou l'archiver

```gherkin
Étant donné une analyse terminée
Quand je télécharge le rapport
Alors une version HTML est disponible à côté de la version Markdown
```
Dépendances : US-17.

---

## Won't have (cette version)
- Révocation automatique des secrets chez les fournisseurs.
- Tableau de bord web ou application de bureau.
- Langages autres que TypeScript/JavaScript et Java.
- Correction automatique des réglages du dépôt.

---

## Récapitulatif et proposition de périmètre MVP

| ID | Story | Priorité | MVP |
|----|-------|----------|-----|
| US-01 | Contrôle à chaque push et PR | Must | ✅ |
| US-02 | Configuration par dépôt | Must | ✅ |
| US-04 | Secrets — code actuel | Must | ✅ |
| US-05 | Secrets — historique | Must | ✅ |
| US-06 | Valeurs de secrets jamais affichées | Must | ✅ |
| US-07 | Dépendances npm | Must | ✅ |
| US-08 | Dépendances Maven | Must | ✅ |
| US-13 | Workflows — permissions | Must | ✅ |
| US-14 | Workflows — actions non épinglées | Must | ✅ |
| US-17 | Rapport + note A–F | Must | ✅ |
| US-18 | Check en échec si critique | Must | ✅ |
| US-21 | Règles déclaratives testées | Must | ✅ |
| US-27 | README d'installation | Must | ✅ |
| US-03 | Installation sur tous les dépôts | Should | ✅ |
| US-19 | Issues sans détail sensible | Should | ✅ |
| US-11 | SAST TypeScript | Should | ✅ |
| US-12 | SAST Java | Should | ✅ |
| US-15 | Workflows — déclencheurs et expressions | Should | ✅ Lot 2 |
| US-09 | Réglages sans jeton (partiel) | Should | ✅ Lot 2 |
| US-10 | Réglages avec jeton | Should | ✅ Lot 2 |
| US-20 | Fermeture auto des issues | Should | ✅ Lot 2 |
| US-22 | PR correction workflows | Should | ✅ Lot 2 |
| US-23 | PR montée de version | Should | ✅ Lot 2 |
| US-25 | Veille hebdo + PR de règles | Should | ✅ Lot 2 |
| US-26 | Résumé dans le Dojo quotidien | Should | ✅ Lot 2 |
| US-24 | PR `.gitignore` | Could | ✅ Livré |
| US-28 | Guide de contribution | Could | ✅ Livré |
| US-29 | Rapport HTML | Could | ✅ Livré |

> Note : il n'y a pas d'US-16. Le numéro a été retiré pendant le découpage.
