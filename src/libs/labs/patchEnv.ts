import type { PatchEnv } from './config';

/** Patch settings from the runtime environment (or .env in dev). Server only: holds a secret. */
export function patchEnv(): PatchEnv {
  return {
    PATCH_ASSISTANT_ENABLED:
      process.env.PATCH_ASSISTANT_ENABLED || import.meta.env.PATCH_ASSISTANT_ENABLED,
    PATCH_SA_CREDENTIALS: process.env.PATCH_SA_CREDENTIALS || import.meta.env.PATCH_SA_CREDENTIALS,
    PATCH_PROJECT: process.env.PATCH_PROJECT || import.meta.env.PATCH_PROJECT,
    PATCH_A2A_URL: process.env.PATCH_A2A_URL || import.meta.env.PATCH_A2A_URL,
    PATCH_DAILY_TURN_LIMIT:
      process.env.PATCH_DAILY_TURN_LIMIT || import.meta.env.PATCH_DAILY_TURN_LIMIT,
  };
}
