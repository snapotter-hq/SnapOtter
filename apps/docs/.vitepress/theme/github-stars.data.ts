// Build-time GitHub star count for the docs navbar. The fetch, fallback and
// outcome split live in github-stars.ts so a unit test can drive them without
// the VitePress loader. See that file for the transient-versus-broken-contract
// rule.
import { defineLoader } from "vitepress";
import { formatCompact, type GitHubStarsData, loadStarCount } from "./github-stars.ts";

declare const data: GitHubStarsData;

export type { GitHubStarsData };
export { data };

export default defineLoader({
  async load(): Promise<GitHubStarsData> {
    return { display: formatCompact(await loadStarCount()) };
  },
});
