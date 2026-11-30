# Contribuer à Secu-Echo

Merci de votre aide ! La contribution la plus utile est une **nouvelle règle de détection**, ou la **correction d'un faux positif**. Il n'est pas nécessaire de connaître le moteur : une règle est un simple fichier YAML, accompagné de ses cas de test.

## Proposer une règle en 5 étapes

1. **Forkez** le dépôt, puis installez les dépendances :
   ```bash
   npm ci
   ```
2. **Créez le squelette** de la règle :
   ```bash
   npm run new-rule -- <famille> <nom-en-kebab-case>
   # familles : secret | sast-ts | sast-java | workflow
   # exemple : npm run new-rule -- secret openai-key  →  rules/secrets/openai-key.yml
   ```
3. **Complétez** le fichier : titre, gravité, motif, recommandation, et **au moins 2 cas positifs et 2 cas négatifs**. Les cas « À compléter » du squelette échouent volontairement tant qu'ils ne sont pas remplacés.
4. **Vérifiez** :
   ```bash
   npm run test:rules   # vos cas de test, en quelques secondes
   npm test && npm run lint
   ```
5. **Ouvrez une pull request.** La CI relance tous les tests. Elle **refuse la règle avec un message explicite** dans les cas suivants : champ obligatoire manquant, identifiant en double, expression régulière invalide, cas positif non détecté ou cas négatif détecté.

## Format d'une règle

```yaml
id: SE-SECRET-EXEMPLE          # unique, préfixe SE-, majuscules et tirets
family: secret                 # secret | sast | workflow
severity: eleve                # critique | eleve | moyen | faible
title: Clé d'API Exemple exposée
files: ['**/*']                # optionnel : motifs glob concernés
excludeFiles: []               # optionnel : motifs glob exclus (tests…)
sensitive: true                # optionnel : par défaut vrai pour les secrets
detector:
  type: regex                  # regex | filename | workflow-permissions | action-pinning
                               # | workflow-pr-target | workflow-expression-injection
  pattern: '\b(?<secret>exk_[A-Za-z0-9]{32})\b'
  flags: ''                    # optionnel : i, m, s, u
  allow: []                    # optionnel : si la correspondance contient l'un de ces textes, ce n'est pas un problème
  allowLine: []                # optionnel : motifs regex de lignes à ignorer
recommendation: >-
  Révoquez la clé dans la console Exemple, puis lisez-la depuis une variable d'environnement.
tests:
  positive:
    - 'cle = "exk_«»Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56"'
    - { file: 'config/app.yml', content: 'apiKey: exk_«»Zz98Yy87Xx76Ww65Vv54Uu43Tt32Ss21' }
  negative:
    - 'cle = process.env.EXEMPLE_KEY'
    - 'cle = "exk_trop_court"'
```

Un cas de test est soit une chaîne (analysée comme le fichier `exemple.txt`), soit un objet `{ file, content }`. L'objet est indispensable pour les détecteurs qui dépendent du chemin : `filename` et les détecteurs de workflows.

## Règles d'or

- **Aucun vrai secret.** Coupez **tout** exemple qui ressemble à un secret avec le marqueur `«»`, **même dans les cas négatifs**. Le marqueur est retiré au moment du test. Sans lui, la *push protection* de GitHub bloque le push : c'est déjà arrivé avec une clé de test Stripe.
- **Le groupe nommé `secret`** désigne la valeur à masquer. Secu-Echo ne l'affiche jamais, mais il s'en sert pour éviter les doublons et masquer les journaux.
- **Gravité :** `critique` bloque la CI de tous les dépôts équipés. Elle est réservée aux secrets dont le préfixe est spécifique et documenté, et aux failles certaines. **Une règle SAST n'est jamais critique**, car l'analyse par motifs donne des faux positifs. En cas de doute, choisissez `eleve`.
- **Expressions régulières :** elles sont appliquées ligne par ligne, et les lignes de plus de 4 000 caractères sont ignorées. Évitez les quantificateurs imbriqués (`(a+)+`), qui provoquent un backtracking catastrophique.
- **Recommandation :** en français, concrète (quoi faire, où), écrite avec vos propres mots. Ne copiez pas un avis de sécurité.
- **Faux positif :** pour corriger une règle existante, ajoutez **d'abord** le cas négatif qui échoue, puis ajustez le motif ou `allow` / `allowLine`.

## Ce qu'une règle ne couvre pas

- **Les dépendances vulnérables** sont détectées grâce à la base OSV.dev, pas par des règles. Inutile d'écrire une règle pour une CVE de bibliothèque.
- **Une nouvelle sorte de détecteur**, au-delà des six types existants, demande une modification du moteur (`src/rules/engine.ts` et `schema.ts`). Ouvrez d'abord une issue pour en discuter.

## Autres contributions

Pour le code TypeScript, suivez [la documentation technique](docs/06-documentation.md). Pensez à lancer `npm run build` et à **commiter `dist/`**, sinon la CI échoue. N'ajoutez jamais de champ contenant la valeur d'un secret au modèle `Finding`.

Chaque mardi, une veille automatisée propose aussi des règles dans des PR `veille-regles/AAAA-MM-JJ`. Elles suivent exactement ce guide et sont relues comme les autres.

En contribuant, vous acceptez que votre contribution soit publiée sous [licence MIT](LICENSE).
