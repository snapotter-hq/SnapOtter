// What leaving this page would lose, for the shell's question before a quit or
// an opened file (leave_guard.rs). Narrower than the idle stop's question
// (webview.rs UNSAVED_WORK): a job and its result stay in the Jobs list, so
// losing the page they were on costs nothing.
//
// "editor": edits in the image editor. "files": files or settings on a page
// that shows no job or result. "none": neither.
(() => {
  try {
    // The web app's own leave guard (navigation-guard.tsx) refuses this event
    // for unsaved edits on /editor, and for a job or a result elsewhere.
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    const parts = window.location.pathname.toLowerCase().split("/").filter(Boolean);
    if (parts[0] === "editor") return leave.defaultPrevented ? "editor" : "none";
    const holds = window.__snapotterHoldsWork;
    if (typeof holds !== "function") return "unknown";
    if (leave.defaultPrevented || !holds()) return "none";
    // The mark counts any click, so look at the page: a downloaded result has
    // left the guard but still shows, and a tool shows its big dropzone only
    // while it has no file. A tool with neither marker asks.
    const settled = '[data-download-button], [data-testid="use-result-as-input"]';
    if (document.querySelector(settled)) return "none";
    return parts.length === 2 && document.querySelector("section.border-dashed") ? "none" : "files";
  } catch {
    return "unknown";
  }
})();
