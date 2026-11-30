#!/usr/bin/env node
/**
 * Outil en ligne de commande de Secu-Echo.
 *
 *   npx github:Prim-Spowa/Secu-Echo setup [--dry-run] [--repo <nom>] [--owner <compte>] [--version <ref>]
 *
 * Jeton : variable GH_TOKEN (ou GITHUB_TOKEN), sinon `gh auth token`.
 * Droits nécessaires : contents et pull requests en écriture, workflows en écriture
 * (un jeton « classic » avec les scopes repo et workflow convient).
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getOctokit } from '@actions/github';
import { octokitSetupApi } from './cli/octokit-setup.js';
import { formatSummary, setup, type SetupOptions } from './cli/setup.js';

const HELP = `Usage : secu-echo setup [options]

Ouvre dans chacun de vos dépôts une pull request qui ajoute le workflow Secu-Echo.

Options :
  --dry-run          Liste les dépôts à équiper sans rien modifier
  --repo <nom>       Ne traite qu'un dépôt
  --owner <compte>   Compte à parcourir (par défaut : l'utilisateur du jeton)
  --version <ref>    Version de Secu-Echo à installer (branche ou tag, par défaut : main)
  -h, --help         Affiche cette aide`;

/** Lecture des arguments ; exportée pour les tests. */
export function parseArgs(argv: string[]): { command?: string; options: SetupOptions; help: boolean } {
  const options: SetupOptions = {};
  let command: string | undefined;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Valeur manquante pour ${a}`);
      return v;
    };
    if (a === '--dry-run') options.dryRun = true;
    else if (a === '--repo') options.repo = value();
    else if (a === '--owner') options.owner = value();
    else if (a === '--version') options.actionRef = value();
    else if (a === '-h' || a === '--help') help = true;
    else if (!a.startsWith('-') && !command) command = a;
    else throw new Error(`Option inconnue : ${a}`);
  }
  return { command, options, help };
}

function token(): string {
  const env = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  if (env) return env;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('Aucun jeton : définissez GH_TOKEN ou connectez-vous avec « gh auth login ».');
  }
}

async function main(): Promise<void> {
  const { command, options, help } = parseArgs(process.argv.slice(2));
  if (help || command !== 'setup') {
    console.log(HELP);
    process.exitCode = help ? 0 : 1;
    return;
  }
  const api = octokitSetupApi(getOctokit(token()) as never);
  console.log(options.dryRun ? 'Simulation (aucune modification) :\n' : 'Installation de Secu-Echo :\n');
  console.log(formatSummary(await setup(api, options)));
}

/** Vrai si ce module est le point d'entrée (lien symbolique npx/npm compris), faux pendant les tests. */
function isEntryPoint(): boolean {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((e: Error) => {
    console.error(`Erreur : ${e.message}`);
    process.exitCode = 1;
  });
}
