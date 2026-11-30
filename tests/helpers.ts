/** Outils de test : création de dépôts git temporaires. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Secrets factices assemblés à l'exécution : ils n'existent jamais en clair
 * dans le dépôt Secu-Echo (ni push protection, ni auto-analyse déclenchée).
 */
export const FAKE = {
  aws: ['AKIA', 'ZQ7XK2M4PL9WTR3B'].join(''),
  github: ['ghp_', 'Zq8Wm3Kd9Lp2Xr7Tn4Vb6Hc1Js5Ga0Fe8Yu2'].join(''),
  dbPassword: ['Kf93', 'hxQ2mz'].join(''),
};

export class TempRepo {
  constructor(readonly dir: string) {}

  static async create(): Promise<TempRepo> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'se-repo-'));
    const repo = new TempRepo(dir);
    repo.git('init', '-q', '-b', 'main');
    repo.git('config', 'user.email', 'test@example.com');
    repo.git('config', 'user.name', 'Test');
    repo.git('config', 'commit.gpgsign', 'false');
    return repo;
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.dir, encoding: 'utf8' }).trim();
  }

  async write(file: string, content: string): Promise<void> {
    await mkdir(path.dirname(path.join(this.dir, file)), { recursive: true });
    await writeFile(path.join(this.dir, file), content);
  }

  async remove(file: string): Promise<void> {
    await rm(path.join(this.dir, file));
  }

  /** Ajoute tout et commite ; renvoie le SHA. */
  commit(message: string): string {
    this.git('add', '-A');
    this.git('commit', '-q', '-m', message);
    return this.git('rev-parse', 'HEAD');
  }
}
