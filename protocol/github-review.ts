export type GithubReview = {
  user?: { login?: string } | string;
  state?: string;
  commit_id?: string;
  submitted_at?: string;
};

export type GithubReviewBinding = {
  ok: boolean;
  approver?: string;
  commitId?: string;
  reason?: string;
};

export function verifyGithubApprovingReview(
  reviews: GithubReview[],
  headSha: string,
): GithubReviewBinding {
  const matching = reviews
    .filter((review) => review.state === "APPROVED" && review.commit_id === headSha)
    .sort((left, right) => (left.submitted_at ?? "").localeCompare(right.submitted_at ?? ""));
  const latest = matching.at(-1);
  if (!latest) {
    return { ok: false, reason: "no approving GitHub review matches the current head SHA" };
  }
  const approver = typeof latest.user === "string" ? latest.user : latest.user?.login;
  if (!approver) {
    return { ok: false, reason: "approving GitHub review is missing a reviewer identity" };
  }
  return { ok: true, approver, commitId: headSha };
}

export async function loadGithubPullReviews(): Promise<GithubReview[] | undefined> {
  const injected = process.env.EH_GITHUB_REVIEWS_JSON?.trim();
  if (injected) {
    const parsed: unknown = JSON.parse(injected);
    if (!Array.isArray(parsed)) {
      throw new Error("EH_GITHUB_REVIEWS_JSON must be a JSON array");
    }
    return parsed as GithubReview[];
  }

  const token = process.env.GITHUB_TOKEN?.trim();
  const repository = process.env.GITHUB_REPOSITORY?.trim();
  const pullNumber = process.env.EH_GITHUB_PR?.trim() ?? pullNumberFromRef(process.env.GITHUB_REF);
  if (!token || !repository || !pullNumber) {
    return undefined;
  }

  const response = await fetch(`https://api.github.com/repos/${repository}/pulls/${pullNumber}/reviews`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "extremely-hardcore-eh",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub review lookup failed with status ${response.status}`);
  }
  const parsed: unknown = await response.json();
  if (!Array.isArray(parsed)) {
    throw new Error("GitHub review lookup returned a non-array payload");
  }
  return parsed as GithubReview[];
}

function pullNumberFromRef(ref: string | undefined): string | undefined {
  const match = ref?.match(/^refs\/pull\/(\d+)\//);
  return match?.[1];
}
