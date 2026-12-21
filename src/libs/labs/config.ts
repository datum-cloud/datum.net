/**
 * Labs feature flags (issue #1958).
 *
 * The "Ask Patch" assistant UI is built but not shipped: there is no backend yet. Keep this
 * false until Patch can answer; the dev server can preview it with `/labs?patch=1`.
 */
export const PATCH_ASSISTANT_ENABLED = false;

/** Whether /labs renders the Patch assistant for this request. */
export function showPatchAssistant(url: URL, isDev: boolean): boolean {
  return PATCH_ASSISTANT_ENABLED || (isDev && url.searchParams.get('patch') === '1');
}
