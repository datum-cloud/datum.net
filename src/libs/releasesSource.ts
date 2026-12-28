// Server-only: where the Releases pages read their milestones. The feedback service
// when FEEDBACK_SERVICE_ENABLED is "true", otherwise GitHub milestones.
import {
  buildIssuesListMarkdown,
  fetchGitHubRoadmaps,
  getRoadmapSlug,
  type RoadmapMilestone,
} from '@libs/githubRoadmap';
import { getFeedbackData, isFeedbackServiceEnabled } from '@libs/feedbackServiceApi';
import { toRoadmapMilestones } from '@libs/feedbackReleases';

export async function getReleaseMilestones(): Promise<RoadmapMilestone[]> {
  if (!isFeedbackServiceEnabled()) return fetchGitHubRoadmaps();
  const { releases, posts } = await getFeedbackData();
  return toRoadmapMilestones(releases, posts, {
    slugOf: getRoadmapSlug,
    issuesListOf: buildIssuesListMarkdown,
  });
}
