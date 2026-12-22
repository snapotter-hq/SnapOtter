// Injected into the shell's one window (app.rs). Remembers whether somebody
// has put work into the page that a reload would lose: added files, changed
// settings, a drawing, an edit. The shell asks before an idle stop
// (webview.rs UNSAVED_WORK). The web app's own leave guard only knows about a
// running job, a result nobody took and an unsaved editor document, and the
// page comes from the installed engine, so this can lean on nothing but DOM
// events, the URL and a few markers the page already has.
//
// Unsure means yes: any click or key press on a page that holds work counts,
// and only a reload or leaving for a page that holds none takes it back.
((window, document) => {
  // Pages that lose something on a reload: the tools (/image/resize), the
  // editor and the automation builder.
  const isWorkPage = (path) => {
    const parts = path.toLowerCase().split("/").filter(Boolean);
    if (parts.length === 1) return parts[0] === "editor" || parts[0] === "automate";
    return parts.length === 2 && !["s", "sign", "__desktop"].includes(parts[0]);
  };
  const MODIFIERS = ["Tab", "Escape", "Shift", "Control", "Alt", "Meta", "CapsLock"];

  let held = false;
  // "Use result as input" makes a result outlive its tool page, so from then
  // on leaving the page takes nothing back.
  let keepsResult = false;
  let path = window.location.pathname;
  // Fields somebody typed in, inside a dialog (settings, feedback) on a page
  // that otherwise holds nothing. They count for as long as they are open.
  const typed = new Set();

  const sync = () => {
    const now = window.location.pathname;
    if (now === path) return;
    path = now;
    // Files travel from one work page to the next, so only a page that holds
    // none drops the mark.
    if (!isWorkPage(now) && !keepsResult) held = false;
  };

  const element = (event) => {
    const start = event.composedPath?.()[0] ?? event.target;
    return start && typeof start.closest === "function" ? start : null;
  };

  const onUse = (event) => {
    sync();
    const target = element(event);
    if (target?.closest('[data-testid="use-result-as-input"]')) keepsResult = true;
    if (!isWorkPage(path)) return;
    // The app's own bar and links lead somewhere else; they add nothing here.
    if (target?.closest("nav, a[href]")) return;
    held = true;
  };

  const onKey = (event) => {
    if (!MODIFIERS.includes(event.key)) onUse(event);
  };

  const onFiles = (event) => {
    sync();
    if (isWorkPage(path)) {
      held = true;
      return;
    }
    // Home keeps files that were dropped or picked until a tool is chosen.
    const files = (event.dataTransfer ?? event.clipboardData ?? event.target)?.files;
    if (path === "/" && files?.length > 0) held = true;
  };

  const onInput = (event) => {
    onFiles(event);
    const target = element(event);
    if (!held && target?.closest('[role="dialog"]')) typed.add(target);
  };

  const stillTyped = () => {
    for (const field of typed) if (!field.isConnected) typed.delete(field);
    return [...typed].some((field) => field.value !== "");
  };

  // The capture phase on the window runs before any handler that could stop
  // the event.
  const listen = (type, handler) =>
    window.addEventListener(type, handler, { capture: true, passive: true });
  listen("pointerdown", onUse);
  listen("click", onUse);
  listen("keydown", onKey);
  listen("drop", onFiles);
  listen("paste", onFiles);
  listen("change", onInput);
  listen("input", onInput);

  // Back and Forward are read lazily: the web app undoes a Back its leave
  // guard refuses, and by the next event the URL has settled.
  for (const name of ["pushState", "replaceState"]) {
    const original = window.history[name];
    window.history[name] = function (...args) {
      sync();
      const result = original.apply(this, args);
      sync();
      return result;
    };
  }

  // A page that never rendered, or crashed into the web app's error screen
  // (one heading, one "go home" button that reloads), has nothing left.
  const isGone = () => {
    const root = document.getElementById("root");
    if (!root) return false;
    if (root.childElementCount === 0) return true;
    return (
      !root.querySelector("main, nav, header, input") &&
      root.querySelector("h1") !== null &&
      root.querySelectorAll("button").length === 1
    );
  };

  window.__snapotterHoldsWork = () => {
    sync();
    return !isGone() && (held || stillTyped());
  };
})(window, document);
