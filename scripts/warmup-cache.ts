#!/usr/bin/env tsx

/**
 * Cache warmup script — pre-populates .cache/*.json before build.
 *
 * Fetches from GitHub (stargazer/roadmaps/changelogs, Projects backlog) and the Payload CMS,
 * then writes to .cache/ so the build can use cached data instead of hitting APIs.
 *
 * Run: pnpm run build:cache (or tsx scripts/warmup-cache.ts)
 * Env: PAYLOAD_URL, PAYLOAD_API_KEY, APP_ID, APP_PRIVATE_KEY, APP_INSTALLATION_ID
 */

import { loadEnv } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, '..');

// Load .env into process.env so libs can read it
const env = loadEnv(process.env.NODE_ENV || 'development', projectRoot, '');
Object.assign(process.env, env);

async function warmup(): Promise<void> {
  console.log('[warmup-cache] Starting cache warmup...\n');

  // Stargazer / GitHub (datum.ts)
  try {
    const { stargazerCount, roadmaps, changelogs } = await import('../src/libs/datum');
    const stars = await stargazerCount();
    const roadmapList = await roadmaps();
    const changelogList = await changelogs();
    console.log(
      `[warmup-cache] Stargazer: ${stars} stars, ${roadmapList.length} roadmaps, ${changelogList.length} changelogs`
    );
  } catch (err) {
    console.warn(
      '[warmup-cache] Stargazer/GitHub failed:',
      err instanceof Error ? err.message : err
    );
  }

  // GitHub Projects backlog (roadmap/backlog page)
  try {
    const { forceRegenerateGitHubBacklog } = await import('../src/libs/githubBacklog');
    const backlogItems = await forceRegenerateGitHubBacklog();
    console.log(`[warmup-cache] GitHub backlog: ${backlogItems.length} items`);
  } catch (err) {
    console.warn('[warmup-cache] GitHub backlog failed:', err instanceof Error ? err.message : err);
  }

  // Payload CMS: blog articles (needs PAYLOAD_URL / PAYLOAD_API_KEY; skipped quietly when absent)
  try {
    const { fetchArticles, fetchArticleBySlug } = await import('../src/libs/cms/articles');

    const articles = await fetchArticles();
    console.log(`[warmup-cache] CMS: ${articles.length} articles`);

    for (const a of articles) {
      await fetchArticleBySlug(a.slug);
    }
    console.log(`[warmup-cache] CMS: cached ${articles.length} article details`);
  } catch (err) {
    console.warn('[warmup-cache] CMS failed:', err instanceof Error ? err.message : err);
  }

  // CMS: authors, team, /hello cards, twins posts
  try {
    const { fetchAuthors, getTeamMembers, getCardMembers } =
      await import('../src/libs/cms/authors');
    const { fetchTwinsPosts } = await import('../src/libs/cms/twinsPosts');

    const authors = await fetchAuthors();
    await getTeamMembers();
    await getCardMembers();
    const twins = await fetchTwinsPosts();
    console.log(
      `[warmup-cache] CMS: ${authors.length} authors, team, cards, ${twins.length} twins posts`
    );
  } catch (err) {
    console.warn('[warmup-cache] CMS authors failed:', err instanceof Error ? err.message : err);
  }

  // GitHub: roadmap milestones (datum-cloud/enhancements)
  try {
    const { fetchGitHubRoadmaps } = await import('../src/libs/githubRoadmap');
    const githubRoadmaps = await fetchGitHubRoadmaps();
    console.log(`[warmup-cache] GitHub: ${githubRoadmaps.length} roadmap milestones`);
  } catch (err) {
    console.warn(
      '[warmup-cache] GitHub roadmaps failed:',
      err instanceof Error ? err.message : err
    );
  }

  console.log('\n[warmup-cache] Done.');
}

warmup().catch((err) => {
  console.error('[warmup-cache] Fatal:', err);
  process.exit(1);
});
