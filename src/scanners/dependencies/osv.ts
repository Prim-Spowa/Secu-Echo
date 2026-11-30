/**
 * Client minimal de l'API publique OSV.dev (https://google.github.io/osv.dev/api/).
 *  - POST /v1/querybatch : identifiants des failles par paquet/version (1 000 requêtes max par appel)
 *  - GET  /v1/vulns/{id} : détail d'une faille
 */
export interface OsvVulnerability {
  id: string;
  summary?: string;
  aliases?: string[];
  severity?: Array<{ type: string; score: string }>;
  affected?: Array<{
    package?: { name: string; ecosystem: string };
    ranges?: Array<{ type: string; events: Array<Record<string, string>> }>;
  }>;
  database_specific?: { severity?: string } & Record<string, unknown>;
}

export interface PackageQuery {
  name: string;
  /** `npm` ou `Maven`. */
  ecosystem: string;
  version: string;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface OsvClientOptions {
  baseUrl?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
  retries?: number;
  batchSize?: number;
  concurrency?: number;
}

export class OsvClient {
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private readonly details = new Map<string, Promise<OsvVulnerability>>();

  constructor(opts: OsvClientOptions = {}) {
    this.baseUrl = opts.baseUrl ?? 'https://api.osv.dev';
    this.fetchFn = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 20000;
    this.retries = opts.retries ?? 2;
    this.batchSize = opts.batchSize ?? 1000;
    this.concurrency = opts.concurrency ?? 8;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        const res = await this.fetchFn(`${this.baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
        if (res.ok) return (await res.json()) as T;
        lastError = new Error(`HTTP ${res.status}`);
        if (res.status < 500 && res.status !== 429) break; // erreur client : inutile de réessayer
      } catch (e) {
        lastError = e;
      }
      if (attempt < this.retries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    throw new Error(`OSV.dev injoignable (${path}) : ${(lastError as Error)?.message ?? lastError}`);
  }

  /** Identifiants des failles de chaque paquet (même ordre que `queries`). */
  async queryBatch(queries: PackageQuery[]): Promise<string[][]> {
    const out: string[][] = [];
    for (let i = 0; i < queries.length; i += this.batchSize) {
      const chunk = queries.slice(i, i + this.batchSize);
      const body = {
        queries: chunk.map((q) => ({ package: { name: q.name, ecosystem: q.ecosystem }, version: q.version })),
      };
      const res = await this.request<{ results: Array<{ vulns?: Array<{ id: string }> }> }>('/v1/querybatch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      for (let j = 0; j < chunk.length; j++) out.push((res.results[j]?.vulns ?? []).map((v) => v.id));
    }
    return out;
  }

  /** Détail d'une faille (mis en cache pour la durée de l'analyse). */
  vulnerability(id: string): Promise<OsvVulnerability> {
    let p = this.details.get(id);
    if (!p) {
      p = this.request<OsvVulnerability>(`/v1/vulns/${encodeURIComponent(id)}`);
      this.details.set(id, p);
    }
    return p;
  }

  /** Détails de plusieurs failles, avec une concurrence limitée. */
  async vulnerabilities(ids: string[]): Promise<Map<string, OsvVulnerability>> {
    const unique = [...new Set(ids)];
    const result = new Map<string, OsvVulnerability>();
    let next = 0;
    const worker = async () => {
      while (next < unique.length) {
        const id = unique[next++]!;
        result.set(id, await this.vulnerability(id));
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, unique.length) }, worker));
    return result;
  }
}

/** Compare deux versions « pointées » (1.10.0 > 1.9.3). Les suffixes (-beta…) sont classés avant la version finale. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = '', pre] = v.replace(/^v/, '').split(/[-+]/, 2);
    return { nums: main.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre && !y.pre) return -1;
  if (!x.pre && y.pre) return 1;
  return (x.pre ?? '').localeCompare(y.pre ?? '');
}

/** Plus petite version corrigée supérieure à la version utilisée, si OSV en connaît une. */
export function fixedVersion(v: OsvVulnerability, pkg: PackageQuery): string | undefined {
  const fixes: string[] = [];
  for (const aff of v.affected ?? []) {
    if (aff.package && (aff.package.name !== pkg.name || aff.package.ecosystem !== pkg.ecosystem)) continue;
    for (const range of aff.ranges ?? []) {
      if (range.type === 'GIT') continue;
      for (const ev of range.events) if (ev.fixed) fixes.push(ev.fixed);
    }
  }
  return fixes.filter((f) => compareVersions(f, pkg.version) > 0).sort(compareVersions)[0];
}
