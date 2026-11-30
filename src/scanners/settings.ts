/**
 * Contrôle des réglages du dépôt (US-09, US-10).
 *
 * Sans jeton administrateur : seules les règles de branche (rulesets), lisibles en
 * lecture, sont vérifiées ; le reste est signalé comme « partiel ».
 * Avec `admin-token` : protection classique de branche, alertes Dependabot,
 * secret scanning et push protection.
 */
import { fingerprint, type Finding, type PartialCheck, type Severity } from '../findings.js';

export const SETTINGS_FILE = '(réglages du dépôt)';

export type Access = 'ok' | 'absent' | 'forbidden';

/** Accès minimal à l'API GitHub, injectable pour les tests. */
export interface SettingsApi {
  /** Champ `security_and_analysis` (visible des administrateurs seulement). */
  getSecurityAndAnalysis(): Promise<Record<string, { status?: string } | undefined> | undefined>;
  /** Types des règles (rulesets) qui s'appliquent à la branche. */
  getBranchRuleTypes(branch: string): Promise<string[]>;
  /** Protection classique : ok = protégée, absent = non protégée, forbidden = droits insuffisants. */
  getClassicProtection(branch: string): Promise<Access>;
  /** Alertes Dependabot : ok = activées, absent = désactivées, forbidden = droits insuffisants. */
  getVulnerabilityAlerts(): Promise<Access>;
}

export interface SettingsScanResult {
  findings: Finding[];
  partialChecks: PartialCheck[];
}

/** Règles de ruleset qui valent protection de la branche. */
const PROTECTING_RULES = new Set(['pull_request', 'non_fast_forward', 'deletion', 'required_status_checks', 'update']);

function settingFinding(ruleId: string, severity: Severity, title: string, recommendation: string, repo: string): Finding {
  return {
    ruleId,
    family: 'settings',
    severity,
    title,
    file: SETTINGS_FILE,
    sensitive: false,
    recommendation,
    fingerprint: fingerprint(ruleId, SETTINGS_FILE, repo),
  };
}

export async function scanSettings(api: SettingsApi, repo: string, defaultBranch: string, hasAdminToken: boolean): Promise<SettingsScanResult> {
  const findings: Finding[] = [];
  const notChecked: string[] = [];

  // 1. Protection de la branche principale : rulesets (lecture) puis protection classique (admin)
  let protectedBranch = false;
  try {
    protectedBranch = (await api.getBranchRuleTypes(defaultBranch)).some((t) => PROTECTING_RULES.has(t));
  } catch {
    // rulesets indisponibles : on se rabat sur la protection classique
  }
  // Sans droits d'administration, l'API peut répondre 404 même pour une branche protégée :
  // la protection classique n'est donc lue qu'avec admin-token.
  if (!protectedBranch && !hasAdminToken) notChecked.push('protection classique de branche');
  if (!protectedBranch && hasAdminToken) {
    const classic = await api.getClassicProtection(defaultBranch).catch((): Access => 'forbidden');
    if (classic === 'absent') {
      findings.push(
        settingFinding(
          'SE-SET-BRANCH-PROTECTION',
          'eleve',
          `Branche principale « ${defaultBranch} » non protégée`,
          'Dans Settings → Rules (ou Branches), protégez la branche principale : PR obligatoire, check Secu-Echo requis, suppression et force-push interdits.',
          repo,
        ),
      );
    } else if (classic === 'forbidden') {
      notChecked.push('protection classique de branche');
    }
  }

  if (!hasAdminToken) {
    notChecked.push('alertes Dependabot', 'secret scanning', 'push protection');
  } else {
    // 2. Alertes Dependabot
    const alerts = await api.getVulnerabilityAlerts().catch((): Access => 'forbidden');
    if (alerts === 'absent') {
      findings.push(
        settingFinding(
          'SE-SET-DEPENDABOT-ALERTS',
          'moyen',
          'Alertes Dependabot désactivées',
          'Activez « Dependabot alerts » dans Settings → Code security : GitHub vous prévient dès qu’une dépendance devient vulnérable, même sans push.',
          repo,
        ),
      );
    } else if (alerts === 'forbidden') notChecked.push('alertes Dependabot');

    // 3. Secret scanning et push protection (champ visible des administrateurs)
    const sa = await api.getSecurityAndAnalysis().catch(() => undefined);
    if (!sa) {
      notChecked.push('secret scanning', 'push protection');
    } else {
      if (sa.secret_scanning?.status === 'disabled') {
        findings.push(
          settingFinding(
            'SE-SET-SECRET-SCANNING',
            'moyen',
            'Secret scanning désactivé',
            'Activez « Secret scanning » dans Settings → Code security : GitHub détecte les secrets connus de ses partenaires et peut prévenir le fournisseur.',
            repo,
          ),
        );
      }
      if (sa.secret_scanning_push_protection?.status === 'disabled') {
        findings.push(
          settingFinding(
            'SE-SET-PUSH-PROTECTION',
            'moyen',
            'Push protection désactivée',
            'Activez « Push protection » dans Settings → Code security : un push contenant un secret reconnu est bloqué avant d’arriver sur GitHub.',
            repo,
          ),
        );
      }
    }
  }

  const partialChecks: PartialCheck[] = [];
  if (notChecked.length > 0) {
    partialChecks.push({
      check: 'Réglages du dépôt',
      family: 'settings',
      reason: `non vérifié : ${[...new Set(notChecked)].join(', ')}. ${
        hasAdminToken
          ? 'Le jeton admin-token n’a pas les droits d’administration sur ce dépôt.'
          : 'Fournissez un jeton administrateur en lecture via l’entrée « admin-token » (secret du dépôt) pour un contrôle complet.'
      }`,
    });
  }
  return { findings, partialChecks };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Octokit générique (octokit.request) */
type RequestFn = (route: string, params?: Record<string, unknown>) => Promise<{ status: number; data: any }>;

const status = (e: unknown) => (e as { status?: number }).status;

/** Adaptateur Octokit → SettingsApi. */
export function octokitSettingsApi(request: RequestFn, owner: string, repo: string): SettingsApi {
  const base = { owner, repo };
  return {
    async getSecurityAndAnalysis() {
      const { data } = await request('GET /repos/{owner}/{repo}', base);
      return data.security_and_analysis ?? undefined;
    },
    async getBranchRuleTypes(branch) {
      const { data } = await request('GET /repos/{owner}/{repo}/rules/branches/{branch}', { ...base, branch, per_page: 100 });
      return (data as Array<{ type: string }>).map((r) => r.type);
    },
    async getClassicProtection(branch) {
      try {
        await request('GET /repos/{owner}/{repo}/branches/{branch}/protection', { ...base, branch });
        return 'ok';
      } catch (e) {
        if (status(e) === 404) return 'absent';
        return 'forbidden';
      }
    },
    async getVulnerabilityAlerts() {
      try {
        await request('GET /repos/{owner}/{repo}/vulnerability-alerts', base);
        return 'ok';
      } catch (e) {
        if (status(e) === 404) return 'absent';
        return 'forbidden';
      }
    },
  };
}
