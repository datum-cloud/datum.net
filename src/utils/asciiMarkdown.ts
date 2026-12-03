// Pure (dependency-free) so it can be unit-tested outside Astro.

/**
 * Normalises common Unicode punctuation to ASCII equivalents so markdown
 * served to the lightbox renders correctly regardless of how the viewer
 * decodes Content-Type charset. Em/en dashes -> hyphen, smart quotes/
 * apostrophes -> straight, arrows -> ASCII arrows, ellipsis -> three dots.
 *
 * Pass anything you produce by hand or pull from a CMS through this helper
 * before responding from a `.md.ts` endpoint.
 */
export function toAsciiMarkdown(input: string): string {
  return input
    .replace(/[—–]/g, '-') // em/en dash
    .replace(/[‘’‚′]/g, "'") // smart single quotes
    .replace(/[“”„″]/g, '"') // smart double quotes
    .replace(/…/g, '...') // ellipsis
    .replace(/→/g, '->') // right arrow
    .replace(/←/g, '<-') // left arrow
    .replace(/\u00a0/g, ' ') // non-breaking space
    .normalize('NFKD') // decompose Latin diacritics so combining marks isolate
    .replace(/\p{M}+/gu, ''); // drop combining marks (Sao Paolo -> Sao Paolo)
}
