// Turns feedback-service posts into the roadmap items the existing Roadmap components
// render, so the page can switch source without new components.
// No alias imports (types only from githubBacklog), so node --test can load it directly.
import type { GitHubBacklogItem, GitHubBacklogStatus } from './githubBacklog';
import { type FeedbackPost, type PostState } from './feedbackService.ts';

/** The post states the Roadmap shows, and the column each lands in. */
const STATUS_BY_STATE: Partial<Record<PostState, GitHubBacklogStatus>> = {
  planning: 'Planning',
  'on-deck': 'On Deck',
  'in-progress': 'In progress',
};

/** A post name is `<org>.<repo>.<issue number>`; GitHub org and repo names fit this. */
const POST_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/;

export function isPostName(value: string): boolean {
  return POST_NAME_PATTERN.test(value);
}

/** The issue number at the end of a post name, or 0 when there is none. */
export function issueNumberOf(name: string): number {
  const match = /\.(\d+)$/.exec(name);
  return match ? Number(match[1]) : 0;
}

/** Categories as the design shows them: `build` becomes `Build`. */
export function categoryLabels(categories: readonly string[]): string[] {
  return categories.map((value) => value.charAt(0).toUpperCase() + value.slice(1));
}

/**
 * Roadmap items from posts: only planning, on-deck and in-progress posts, by issue
 * number like the GitHub source (sortBacklogItems in githubBacklog.ts).
 */
export function toRoadmapItems(posts: readonly FeedbackPost[]): GitHubBacklogItem[] {
  const byNumber = [...posts].sort((a, b) => issueNumberOf(a.name) - issueNumberOf(b.name));
  return byNumber.flatMap((post) => {
    const status = STATUS_BY_STATE[post.state];
    if (!status) return [];
    return [
      {
        number: issueNumberOf(post.name),
        detailKey: post.name,
        title: post.title,
        url: post.githubUrl,
        labels: categoryLabels(post.categories),
        status,
        body: '',
        excerpt: post.summary,
        votes: post.votes,
      },
    ];
  });
}
