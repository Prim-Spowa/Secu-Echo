#!/usr/bin/env node
// Crée le squelette d'une nouvelle règle : npm run new-rule -- <famille> <nom>
//   famille : secret | sast-ts | sast-java | workflow
//   nom     : kebab-case, ex. « openai-key »
// Exemple : npm run new-rule -- secret openai-key  →  rules/secrets/openai-key.yml (SE-SECRET-OPENAI-KEY)
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const FAMILIES = {
  secret: { dir: 'rules/secrets', prefix: 'SE-SECRET', family: 'secret', severity: 'eleve', files: null },
  'sast-ts': { dir: 'rules/sast/typescript', prefix: 'SE-SAST-TS', family: 'sast', severity: 'moyen', files: "['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs']" },
  'sast-java': { dir: 'rules/sast/java', prefix: 'SE-SAST-JAVA', family: 'sast', severity: 'moyen', files: "['**/*.java']" },
  workflow: { dir: 'rules/workflows', prefix: 'SE-WF', family: 'workflow', severity: 'moyen', files: "['.github/workflows/*.yml', '.github/workflows/*.yaml']" },
};

const [familyArg, name] = process.argv.slice(2);
const conf = FAMILIES[familyArg];
if (!conf || !name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
  console.error(`Usage : npm run new-rule -- <${Object.keys(FAMILIES).join('|')}> <nom-en-kebab-case>`);
  process.exit(1);
}
const file = path.join(conf.dir, `${name}.yml`);
if (existsSync(file)) {
  console.error(`La règle ${file} existe déjà.`);
  process.exit(1);
}
const id = `${conf.prefix}-${name.toUpperCase()}`;
const secret = conf.family === 'secret';
const content = `id: ${id}
family: ${conf.family}
severity: ${conf.severity} # critique | eleve | moyen | faible — une règle SAST n'est jamais critique
title: À compléter (ce que la règle détecte, en une ligne)
${conf.files ? `files: ${conf.files}\n` : ''}${conf.family === 'sast' ? "excludeFiles: ['**/*.spec.ts', '**/*.test.*', '**/src/test/**']\n" : ''}${conf.family === 'sast' ? 'sensitive: false # true si la faille est exploitable (issue publique sans détail)\n' : ''}detector:
  type: regex
  # ${secret ? 'Le groupe nommé « secret » désigne la valeur à masquer.' : 'Motif appliqué ligne par ligne. Pas de quantificateurs imbriqués.'}
  pattern: '${secret ? '\\b(?<secret>PREFIXE_[A-Za-z0-9]{32})\\b' : 'motifDangereux\\s*\\('}'
recommendation: >-
  À compléter : quoi faire concrètement, en une ou deux phrases.
tests:
  # Coupez avec «» tout exemple qui ressemble à un vrai secret, y compris dans les négatifs.
  positive:
    - '${secret ? 'cle = "PREFIXE_«»Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56"' : 'motifDangereux(donnee);'}'
    - 'À compléter : un second cas qui doit être détecté'
  negative:
    - '${secret ? 'cle = process.env.CLE' : 'fonctionSure(donnee);'}'
    - 'À compléter : un second cas qui ne doit PAS être détecté'
`;
await mkdir(conf.dir, { recursive: true });
await writeFile(file, content);
console.log(`✅ ${file} créé (${id}). Complétez-le puis lancez : npm test`);
