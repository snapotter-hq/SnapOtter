/**
 * Whether a hostname (as `location.hostname` spells it) only reaches the
 * machine the browser runs on. Another device can't open a link to it: the
 * desktop app's address, or a self-hosted instance opened at localhost.
 */
export function isLoopbackHost(hostname: string = window.location.hostname): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  );
}
