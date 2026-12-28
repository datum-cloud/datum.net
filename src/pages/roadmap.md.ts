// Dynamic markdown export of /roadmap. Pulls from the same source (GitHub
// Projects, or the feedback service) that RoadmapBacklog.astro renders from, so the list stays
// current without manual edits. SSR so cache invalidations propagate.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getCollectionEntry } from '@utils/collectionUtils';
import { getRoadmapItems } from '@libs/roadmapSource';
import type { GitHubBacklogItem } from '@libs/githubBacklog';
import { toAsciiMarkdown } from '@utils/markdownExport';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

function renderItem(item: GitHubBacklogItem): string {
  const labels = item.labels.length > 0 ? ` _(${item.labels.join(', ')})_` : '';
  return `- **[${item.status}]** [#${item.number} ${item.title}](${item.url})${labels}`;
}

export const GET: APIRoute = async () => {
  try {
    const page = await getCollectionEntry('pages', 'roadmap');

    const title = page?.data.title ?? 'Product roadmap';
    const description =
      page?.data.meta?.description ??
      page?.data.description ??
      'Planned improvements and features not yet scheduled into a release cycle.';

    const items = await getRoadmapItems();

    const sections: string[] = [
      `# ${title}`,
      '',
      description,
      '',
      `_${items.length} item${items.length === 1 ? '' : 's'} in progress, on deck, or planning._`,
    ];

    if (items.length === 0) {
      sections.push('', 'No items available at this time.');
    } else {
      // Flat list matching the order the page renders — no grouping.
      sections.push('');
      for (const item of items) {
        sections.push(renderItem(item));
      }
    }

    const canonicalUrl = 'https://www.datum.net/roadmap';
    sections.push(
      '',
      '---',
      '',
      'Want to propose a new feature? [Start a discussion on GitHub](https://github.com/orgs/datum-cloud/discussions/categories/feature-requests).',
      '',
      `Source: <${canonicalUrl}>`,
      ''
    );

    const body = toAsciiMarkdown(sections.join('\n'));
    return new Response(body, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        // Backlog is cached for 24 h on GitHub's side; match that TTL.
        'Cache-Control': 'public, max-age=86400, s-maxage=86400',
        ...markdownSeoHeaders(canonicalUrl),
      },
    });
  } catch (error) {
    console.error('Failed to serve /roadmap.md:', error);
    return new Response('Error generating markdown', { status: 500 });
  }
};
