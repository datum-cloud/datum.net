// Server-only: where the Roadmap reads its items. The feedback service when
// FEEDBACK_SERVICE_ENABLED is "true", otherwise the GitHub project board.
import { fetchGitHubBacklog, getGitHubBacklogItem } from '@libs/githubBacklog';
import type { GitHubBacklogItem } from '@libs/githubBacklog';
import { renderIssueMarkdown } from '@libs/githubMarkdown';
import { getFeedbackData, isFeedbackServiceEnabled } from '@libs/feedbackServiceApi';
import { categoryLabels, isPostName, issueNumberOf, toRoadmapItems } from '@libs/feedbackRoadmap';

export interface RoadmapItemDetail {
  number: number;
  title: string;
  url: string;
  labels: string[];
  /** Sanitised HTML of the item's body. */
  html: string;
  /** Feedback-service posts only: the post name (vote key) and its upvotes. */
  name?: string;
  votes?: number;
}

export async function getRoadmapItems(): Promise<GitHubBacklogItem[]> {
  if (!isFeedbackServiceEnabled()) return fetchGitHubBacklog();
  const { posts } = await getFeedbackData();
  return toRoadmapItems(posts);
}

/**
 * The drawer's detail for `key`: a post name when the feedback service is on, an
 * issue number otherwise. 'invalid' when the key can't be one; null when not found.
 */
export async function getRoadmapItemDetail(
  key: string | undefined
): Promise<RoadmapItemDetail | null | 'invalid'> {
  if (!key) return 'invalid';

  if (isFeedbackServiceEnabled()) {
    if (!isPostName(key)) return 'invalid';
    // Any public post, not only roadmap ones: the Feedback page opens the same drawer.
    // Hidden posts are never in the list, so they 404 here.
    const { posts } = await getFeedbackData();
    const post = posts.find((candidate) => candidate.name === key);
    if (!post) return null;
    return {
      number: issueNumberOf(post.name),
      title: post.title,
      url: post.githubUrl,
      labels: categoryLabels(post.categories),
      // Sanitised by the feedback service against an allow-list (docs/website.md).
      html: post.bodyHTML,
      name: post.name,
      votes: post.votes,
    };
  }

  const number = Number(key);
  if (!Number.isSafeInteger(number) || number <= 0) return 'invalid';
  const item = await getGitHubBacklogItem(number);
  if (!item) return null;
  return {
    number: item.number,
    title: item.title,
    url: item.url,
    labels: item.labels,
    html: await renderIssueMarkdown(item.body),
  };
}
