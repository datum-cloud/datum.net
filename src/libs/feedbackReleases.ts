// Turns feedback-service releases into the milestones the existing Releases pages
// render. No alias imports (types only from githubRoadmap), so node --test can load it.
import type { RoadmapMilestone } from './githubRoadmap';
import type { FeedbackPost, FeedbackRelease } from './feedbackService.ts';
import { issueNumberOf } from './feedbackRoadmap.ts';

/**
 * Release artwork and URLs are keyed by datum-cloud/enhancements milestone number, as
 * on GitHub today; milestones of other repos would collide with those numbers.
 */
const RELEASE_NAME_PATTERN = /^datum-cloud\.enhancements\.(\d+)$/;
const GITHUB_URL_PATTERN = /^https:\/\/github\.com\/[\w.\/#-]+$/;

export interface IncludedIssue {
  number: number;
  title: string;
  url: string;
}

export interface MilestoneHelpers {
  slugOf: (milestone: { title: string }) => string;
  /** HTML listing what a release includes; '' when there is nothing to list. */
  issuesListOf: (issues: IncludedIssue[]) => string;
}

/** Milestones from releases, oldest first like the GitHub source. */
export function toRoadmapMilestones(
  releases: readonly FeedbackRelease[],
  posts: readonly FeedbackPost[],
  { slugOf, issuesListOf }: MilestoneHelpers
): RoadmapMilestone[] {
  const postsByName = new Map(posts.map((post) => [post.name, post]));

  return releases
    .flatMap((release) => {
      const match = RELEASE_NAME_PATTERN.exec(release.name);
      if (!match) return [];

      // A post can be hidden or gone; list only the ones the service still has. The
      // list puts the URL in an href, so only plain GitHub links are let through.
      const included = release.posts.flatMap((name) => {
        const post = postsByName.get(name);
        if (!post || !GITHUB_URL_PATTERN.test(post.githubUrl)) return [];
        return [{ number: issueNumberOf(name), title: post.title, url: post.githubUrl }];
      });
      const summary = [release.descriptionHTML, issuesListOf(included)]
        .filter((part) => part.trim())
        .join('\n\n');

      return [
        {
          number: Number(match[1]),
          title: release.title,
          slug: slugOf({ title: release.title }),
          ...(summary ? { summary } : {}),
          releaseDate: release.dueOn,
          githubUrl: release.githubUrl,
          shipped: release.shipped,
        },
      ];
    })
    .sort((a, b) => new Date(a.releaseDate).getTime() - new Date(b.releaseDate).getTime());
}
