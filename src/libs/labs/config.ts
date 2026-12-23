/**
 * Ask Patch settings (issue #1958). Off unless PATCH_ASSISTANT_ENABLED is "true" and the service
 * account and project are set; the dev server can preview the UI with `/labs?patch=1`.
 *
 * Before enabling it in production:
 * - Patch must be able to turn off project memory for the Labs project. Every visitor shares that
 *   project, so one visitor's saved note would reach the others.
 * - The per-visitor limit needs the real visitor IP. Astro ignores X-Forwarded-For until
 *   `security.allowedDomains` is set, so behind the gateway all visitors share the proxy's IP.
 */
export interface PatchEnv {
  PATCH_ASSISTANT_ENABLED?: string;
  PATCH_SA_CREDENTIALS?: string;
  PATCH_PROJECT?: string;
  PATCH_A2A_URL?: string;
  PATCH_DAILY_TURN_LIMIT?: string;
}

export interface PatchSettings {
  /** Credentials JSON of the service account that chats on visitors' behalf. */
  credentials: string;
  project: string;
  url: string;
  dailyLimit: number;
}

const DEFAULT_A2A_URL = 'https://patch.datum.net/a2a';
const DEFAULT_DAILY_TURN_LIMIT = 1000;

/** Settings for talking to Patch, or null when it is not configured. */
export function readPatchSettings(env: PatchEnv): PatchSettings | null {
  if (!env.PATCH_SA_CREDENTIALS || !env.PATCH_PROJECT) return null;
  const limit = Number(env.PATCH_DAILY_TURN_LIMIT);
  return {
    credentials: env.PATCH_SA_CREDENTIALS,
    project: env.PATCH_PROJECT,
    url: env.PATCH_A2A_URL || DEFAULT_A2A_URL,
    dailyLimit: Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_DAILY_TURN_LIMIT,
  };
}

export function isPatchEnabled(env: PatchEnv): boolean {
  return env.PATCH_ASSISTANT_ENABLED === 'true' && readPatchSettings(env) !== null;
}

/** Whether /labs renders the Patch assistant for this request. */
export function showPatchAssistant(url: URL, isDev: boolean, env: PatchEnv): boolean {
  return isPatchEnabled(env) || (isDev && url.searchParams.get('patch') === '1');
}
