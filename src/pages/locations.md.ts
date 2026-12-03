// Dynamic markdown export of /locations, for agents: every location with the Datum
// services that run there. Same data as the page (platform API, falling back to
// src/data/locations.json), so it is rendered per request too.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getEntry } from 'astro:content';
import { REGIONS } from '@libs/networkLocations';
import { getNetworkLocations } from '@libs/networkLocationsApi';
import { toAsciiMarkdown } from '@utils/markdownExport';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

export const GET: APIRoute = async () => {
  try {
    const page = await getEntry('pages', 'locations');
    const { locations, services } = await getNetworkLocations();
    const labelById = new Map(services.map((svc) => [svc.id, svc.label]));

    const sections: string[] = [
      `# ${page?.data.title ?? 'Network Locations'}`,
      '',
      'Located where it matters most.',
    ];

    // Prefer the longer, more descriptive meta.description over the page's
    // short subtitle. The MDX body is empty for this page.
    const lede =
      page?.data.meta?.description ??
      page?.data.description ??
      "Datum's network is deployed at major internet peering points for low-latency access to public clouds, AI clouds, and end users.";
    sections.push('', lede);

    sections.push(
      '',
      `Services: ${services.map((svc) => svc.label).join(', ')}. Each location lists the services available there.`
    );

    // Locations outside the five regions (a country not mapped yet) are listed last.
    const groups = [
      ...REGIONS.map((region) => ({ key: region.key, heading: `${region.name} (${region.key})` })),
      { key: 'Other', heading: 'Other' },
    ];
    for (const group of groups) {
      const items = locations.filter((loc) => loc.group === group.key);
      if (items.length === 0) continue;
      sections.push('', `## ${group.heading}`, '');
      for (const loc of items) {
        const available = loc.services.map((id) => labelById.get(id) ?? id);
        sections.push(
          `- ${loc.city} (${loc.regionCode}): ${available.length ? available.join(', ') : 'no services yet'}`
        );
      }
    }

    const canonicalUrl = 'https://www.datum.net/locations';
    sections.push(
      '',
      '## Why these cities',
      '',
      'The world is big, but the internet gathers in a smaller set of key "football cities" - Amsterdam, Ashburn, Tokyo, and a handful of others - where major providers interconnect and exchange traffic. Datum is deployed where the internet actually lives, which means lower latency for your users and shorter, cheaper paths to AWS, GCP, Azure, and the major AI clouds.',
      '',
      '---',
      '',
      `Source: <${canonicalUrl}>`,
      ''
    );

    const body = toAsciiMarkdown(sections.join('\n'));
    return new Response(body, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=300',
        ...markdownSeoHeaders(canonicalUrl),
      },
    });
  } catch (error) {
    console.error('Failed to serve /locations.md:', error);
    return new Response('Error generating markdown', { status: 500 });
  }
};
