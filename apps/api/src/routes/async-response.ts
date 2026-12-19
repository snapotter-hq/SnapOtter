import { createJobStreamToken } from "../lib/job-stream-token.js";
import { isRestrictedAnonymousUser } from "../lib/shared-surfaces.js";

export type AsyncAcceptedPayload = {
  jobId: string;
  async: true;
  statusUrl: string;
  progressUrl: string;
  progressJobId?: string;
  artifactJobId?: string;
};

export function buildJobProgressUrl(jobId: string): string {
  const path = `/api/v1/jobs/${jobId}/progress`;
  // A restricted no-login instance shares one synthetic user, so the bare job
  // UUID would let any visitor watch another's stream (#6417). The 202 answer
  // is the only place the creator learns this job's capability. Optional-auth
  // signed-in sessions also get the token; they stay authorized by ownership.
  return isRestrictedAnonymousUser(null) ? `${path}?token=${createJobStreamToken(jobId)}` : path;
}

// The job row and its SSE stream are keyed by the progress id, so both URLs
// derive from the id the client polls with.
export function buildAsyncAcceptedPayload(
  artifactJobId: string,
  clientJobId?: string | null,
): AsyncAcceptedPayload {
  const progressJobId = clientJobId && clientJobId.length > 0 ? clientJobId : artifactJobId;
  const urls = {
    statusUrl: `/api/v1/jobs/${progressJobId}`,
    progressUrl: buildJobProgressUrl(progressJobId),
  };

  if (progressJobId === artifactJobId) {
    return { jobId: artifactJobId, async: true, ...urls };
  }

  return {
    jobId: progressJobId,
    progressJobId,
    artifactJobId,
    async: true,
    ...urls,
  };
}
