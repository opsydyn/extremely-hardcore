export type GithubReview = {
  user?: { login?: string; type?: string } | string;
  state?: string;
  commit_id?: string;
  submitted_at?: string;
  author_association?: string;
};

export type GithubReviewBinding = {
  ok: boolean;
  approver?: string;
  commitId?: string;
  reason?: string;
};

import { fetchGithubApi } from "./github-api";

const AUTHORITATIVE_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export function resolveGithubHeadSha(workspaceRoot: string, localHead: string): string {
  return process.env.GITHUB_PR_HEAD_SHA?.trim() || localHead;
}

export function verifyGithubApprovingReview(
  reviews: GithubReview[],
  headSha: string,
): GithubReviewBinding {
  const latestByReviewer = new Map<string, GithubReview>();
  reviews.forEach((review, index) => {
    const reviewer = reviewerLogin(review);
    if (!reviewer || !isAuthoritativeReview(review)) {
      return;
    }
    const previous = latestByReviewer.get(reviewer);
    if (!previous || compareReviews(previous, review, index) <= 0) {
      latestByReviewer.set(reviewer, review);
    }
  });

  const latest = [...latestByReviewer.values()];
  if (latest.some((review) => review.state === "CHANGES_REQUESTED")) {
    return { ok: false, reason: "an authoritative reviewer requested changes" };
  }

  const approved = latest.find((review) => review.state === "APPROVED" && review.commit_id === headSha);
  if (!approved) {
    return { ok: false, reason: "no authoritative approving GitHub review matches the current head SHA" };
  }
  const approver = reviewerLogin(approved);
  if (!approver) {
    return { ok: false, reason: "approving GitHub review is missing a reviewer identity" };
  }
  return { ok: true, approver, commitId: headSha };
}

export async function loadGithubPullReviews(): Promise<GithubReview[] | undefined> {
  const token = process.env.GITHUB_TOKEN?.trim();
  const repository = process.env.GITHUB_REPOSITORY?.trim();
  const pullNumber = process.env.EH_GITHUB_PR?.trim() ?? pullNumberFromRef(process.env.GITHUB_REF);
  if (!token || !repository || !pullNumber) {
    return undefined;
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || !/^[0-9]+$/.test(pullNumber)) {
    throw new Error("GitHub review lookup requires a repository and pull request number");
  }

  const response = fetchGithubApi(`/repos/${repository}/pulls/${pullNumber}/reviews`, token);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`GitHub review lookup failed with status ${response.status}`);
  }
  const parsed: unknown = JSON.parse(response.body);
  if (!Array.isArray(parsed)) {
    throw new Error("GitHub review lookup returned a non-array payload");
  }
  return parsed as GithubReview[];
}

export async function loadGithubReviewBinding(workspaceRoot: string, localHead: string): Promise<GithubReviewBinding | undefined> {
  const reviews = await loadGithubPullReviews();
  if (!reviews) {
    return undefined;
  }
  return verifyGithubApprovingReview(reviews, resolveGithubHeadSha(workspaceRoot, localHead));
}

function isAuthoritativeReview(review: GithubReview): boolean {
  if (!AUTHORITATIVE_ASSOCIATIONS.has(review.author_association ?? "")) {
    return false;
  }
  const user = review.user;
  if (typeof user === "object" && user?.type === "Bot") {
    return false;
  }
  const login = reviewerLogin(review);
  return Boolean(login) && !login?.endsWith("[bot]");
}

function reviewerLogin(review: GithubReview): string | undefined {
  return typeof review.user === "string" ? review.user : review.user?.login;
}

function compareReviews(left: GithubReview, right: GithubReview, rightIndex: number): number {
  const time = (left.submitted_at ?? "").localeCompare(right.submitted_at ?? "");
  if (time !== 0) {
    return time;
  }
  return rightIndex === 0 ? 0 : -1;
}

function pullNumberFromRef(ref: string | undefined): string | undefined {
  const match = ref?.match(/^refs\/pull\/(\d+)\//);
  return match?.[1];
}
