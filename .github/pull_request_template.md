## Ce que fait cette PR

<!-- Nouvelle règle, correction d'un faux positif, autre… -->

## Pour une règle

- [ ] Identifiant unique `SE-…`, gravité justifiée (une règle SAST n'est jamais `critique`)
- [ ] Au moins 2 cas positifs et 2 cas négatifs
- [ ] Tout exemple qui ressemble à un secret est coupé par `«»` (positifs **et** négatifs)
- [ ] `npm run test:rules` et `npm run lint` passent
- [ ] Source ou justification (lien vers l'avis, la documentation de l'éditeur…) :

## Pour du code

- [ ] Tests ajoutés, `npm test` passe, `npm run build` lancé et `dist/` commité
- [ ] Aucune valeur de secret ne peut apparaître dans un `Finding`, un rapport ou une issue
