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

// The job row and its SSE stream are keyed by the progress id, so both URLs
// derive from the id the client polls with.
export function buildAsyncAcceptedPayload(
  artifactJobId: string,
  clientJobId?: string | null,
): AsyncAcceptedPayload {
  const progressJobId = clientJobId && clientJobId.length > 0 ? clientJobId : artifactJobId;
  const progressPath = `/api/v1/jobs/${progressJobId}/progress`;
  // A restricted no-login instance shares one synthetic user, so the bare job
  // UUID would let any visitor watch another's stream (#6417). The 202 answer
  // is the only place the creator learns this job's capability. Optional-auth
  // signed-in sessions also get the token; they stay authorized by ownership.
  const progressUrl = isRestrictedAnonymousUser(null)
    ? `${progressPath}?token=${createJobStreamToken(progressJobId)}`
    : progressPath;
  const urls = {
    statusUrl: `/api/v1/jobs/${progressJobId}`,
    progressUrl,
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
