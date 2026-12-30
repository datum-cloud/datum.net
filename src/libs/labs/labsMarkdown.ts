/**
 * Renders a short's markdown for /labs/<slug>. Same pipeline as the blog (figures, Mermaid,
 * Expressive Code, external links) plus `rehype-sanitize`: shorts come from another repo
 * (github.com/datum-labs/shorts), so raw HTML in them must not run script on datum.net.
 */
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import GithubSlugger from 'github-slugger';
import rehypeExpressiveCode from 'rehype-expressive-code';
import { expressiveCodeRehypeOptions } from '../../utils/expressiveCodeOptions.ts';
import { transformMarkdownFigures } from '../../utils/markdownFigure.ts';
import { rehypeExternalLinks } from '../../plugins/rehypeExternalLinks.ts';
import { rehypeMermaid } from '../../plugins/rehypeMermaid.ts';
import type { Element, ElementContent, Root, RootContent } from 'hast';

/** GitHub-like allowlist, plus figures and the ids authors put on headings. */
const schema: SanitizeSchema = {
  ...defaultSchema,
  clobber: [],
  tagNames: [...(defaultSchema.tagNames ?? []), 'figure', 'figcaption'],
  attributes: {
    ...defaultSchema.attributes,
    figure: [['className', /^figure--[a-z]+$/]],
  },
};

const isBlank = (node: RootContent) => node.type === 'text' && !node.value.trim();
const isElement = (node: RootContent | undefined, tag: string): node is Element =>
  node?.type === 'element' && node.tagName === tag;

/** The `<em>` of a paragraph that is nothing but one italic run, else undefined. */
function italicOnly(node: RootContent | undefined): Element | undefined {
  if (!isElement(node, 'p')) return undefined;
  const kids = node.children.filter((child) => !(child.type === 'text' && !child.value.trim()));
  return kids.length === 1 && kids[0].type === 'element' && kids[0].tagName === 'em'
    ? kids[0]
    : undefined;
}

/**
 * Shorts caption an image with the italic line under it (`![alt](x.png)` then `*Caption*`).
 * That line becomes the figure's caption, replacing the alt-text one, so it isn't shown twice.
 */
function rehypeLabsFigureCaptions() {
  return (tree: Root) => {
    const out: RootContent[] = [];
    const nodes = tree.children;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      out.push(node);
      if (!isElement(node, 'figure')) continue;
      let j = i + 1;
      while (j < nodes.length && isBlank(nodes[j])) j++;
      const em = italicOnly(nodes[j]);
      if (!em) continue;
      const caption: Element = {
        type: 'element',
        tagName: 'figcaption',
        properties: {},
        children: em.children as ElementContent[],
      };
      node.children = [
        ...node.children.filter(
          (child) => !(child.type === 'element' && child.tagName === 'figcaption')
        ),
        caption,
      ];
      i = j;
    }
    tree.children = out;
  };
}

const textOf = (node: ElementContent): string =>
  node.type === 'text'
    ? node.value
    : node.type === 'element'
      ? node.children.map(textOf).join('')
      : '';

/** Heading ids the way GitHub makes them, so `#anchors` written for GitHub land here too. */
function rehypeGithubHeadingIds() {
  return (tree: Root) => {
    const slugger = new GithubSlugger();
    const visit = (nodes: RootContent[]) => {
      for (const node of nodes) {
        if (node.type !== 'element') continue;
        if (/^h[1-6]$/.test(node.tagName) && !node.properties.id) {
          node.properties.id = slugger.slug(node.children.map(textOf).join(''));
        }
        visit(node.children);
      }
    };
    visit(tree.children);
  };
}

export async function renderLabsMarkdown(markdown: string): Promise<string> {
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, schema)
    .use(rehypeGithubHeadingIds)
    .use(rehypeLabsFigureCaptions)
    .use(rehypeExternalLinks)
    .use(rehypeMermaid)
    // @ts-expect-error rehypeExpressiveCode types are not fully inferred by unified
    .use(rehypeExpressiveCode, expressiveCodeRehypeOptions)
    .use(rehypeStringify)
    .process(transformMarkdownFigures(markdown));
  return String(file);
}
