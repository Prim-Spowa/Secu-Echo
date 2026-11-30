// Construit dist/index.js (l'action) et dist/cli.js (outil d'installation).
// Bundle ESM : les dépendances CommonJS reçoivent un `require` via createRequire.
import { build } from 'esbuild';

const banner = {
  js: "import { createRequire as __seCreateRequire } from 'node:module'; const require = __seCreateRequire(import.meta.url);",
};

for (const [entry, out] of [
  ['src/index.ts', 'dist/index.js'],
  ['src/cli.ts', 'dist/cli.js'],
]) {
  await build({
    entryPoints: [entry],
    outfile: out,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner,
    legalComments: 'none',
    logLevel: 'warning',
  });
}
console.log('dist/ construit');
