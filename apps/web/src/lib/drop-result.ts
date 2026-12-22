/**
 * Explicit result a page drop handler records on the drop event for the
 * desktop shell's open-files bridge.
 *
 * The bridge replays a synthetic drop, but handlers call preventDefault()
 * before deciding whether to take the files, so defaultPrevented cannot tell
 * acceptance from rejection. Handlers mark the event only once they have
 * decided. An unmarked event means no mounted handler handled it yet, and the
 * bridge keeps retrying. The snapotter-drop-result meta tag in index.html
 * tells the bridge that this page marks its drops.
 */
export const DROP_RESULT_PROPERTY = "snapotterOpenDropResult";
export type DropResult = "accepted" | "rejected";

export function signalDropResult(event: Event | { nativeEvent?: Event }, result: DropResult): void {
  const target = ("nativeEvent" in event && event.nativeEvent) || event;
  (target as unknown as Record<string, unknown>)[DROP_RESULT_PROPERTY] = result;
}
