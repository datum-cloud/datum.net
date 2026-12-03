import { toAsciiMarkdown } from './asciiMarkdown.ts';

export interface FrontmatterFields {
  title: string;
  description: string;
  canonical: string;
}

/**
 * Quote a value as a single-line YAML double-quoted scalar.
 *
 * The value is ASCII-normalised *before* quoting. Served markdown is later run
 * through toAsciiMarkdown, which turns curly quotes into straight `"`; doing
 * that after quoting would leave an unescaped quote inside the scalar and
 * break the header (`Meet “Datum”` -> `title: "Meet "Datum""`).
 */
function yamlString(value: string): string {
  return JSON.stringify(toAsciiMarkdown(value).replace(/\s+/g, ' ').trim());
}

/** Build a `---` YAML frontmatter block, omitting empty fields. */
export function buildFrontmatter(fields: Readonly<FrontmatterFields>): string {
  const lines = (Object.entries(fields) as [keyof FrontmatterFields, string][])
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}: ${yamlString(value)}`);
  return ['---', ...lines, '---'].join('\n');
}
