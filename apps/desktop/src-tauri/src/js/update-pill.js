// Called by the shell (update_pill.rs) with the update card to draw, or null
// to take it away. It draws over whatever page the window shows: the bundled
// setup page or the runtime's web app, which is downloaded separately and
// can't be changed by a shell release.
//
// The page talks to nothing native. A click navigates to one of two fixed
// addresses that the shell's navigation handler recognises and cancels, so
// the most any page content could do is press a button the shell is already
// showing. Everything that was found, downloaded and verified stays in Rust.
(card) => {
  const HOST_ID = "snapotter-update";
  const SIGNALS = {
    primary: "https://update.snapotter.invalid/primary",
    later: "https://update.snapotter.invalid/later",
  };
  const CSS = `
    :host { all: initial; }
    .card {
      --surface: #fff; --text: #1a1814; --muted: #6b6560; --border: #ddd6cc;
      --fill: #e07832; --fill-hover: #f09550; --on-fill: #1a1814; --track: #ede7dd;
      --ring: #a85518;
      position: fixed; inset-block-end: 1.25rem; inset-inline: 0;
      margin-inline: auto; box-sizing: border-box; z-index: 2147483646;
      inline-size: max-content; min-inline-size: min(20rem, calc(100vw - 2rem));
      max-inline-size: min(27rem, calc(100vw - 2rem));
      display: grid; gap: 0.625rem; padding: 0.875rem 1rem;
      background: var(--surface); color: var(--text);
      border: 1px solid var(--border); border-radius: 0.75rem;
      box-shadow: 0 8px 28px rgb(0 0 0 / 0.18);
      font: 400 0.875rem/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
      text-align: start; overflow-wrap: anywhere;
    }
    .card.dark {
      --surface: #1b1916; --text: #f4f1ea; --muted: #b3aca2; --border: #3d372f;
      --track: #34302a; --ring: #f4ae76;
      box-shadow: 0 8px 28px rgb(0 0 0 / 0.5);
    }
    p { margin: 0; }
    .title { font-weight: 600; }
    .detail, .amount { color: var(--muted); font-size: 0.8125rem; }
    .amount { font-variant-numeric: tabular-nums; }
    [hidden] { display: none !important; }
    .bar { block-size: 0.375rem; border-radius: 1rem; background: var(--track); overflow: hidden; }
    .fill { block-size: 100%; inline-size: 0; border-radius: inherit; background: var(--fill); }
    .busy .fill { inline-size: 35%; animation: slide 1.4s ease-in-out infinite alternate; }
    @keyframes slide { from { margin-inline-start: 0; } to { margin-inline-start: 65%; } }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; }
    button {
      font: inherit; font-weight: 600; cursor: pointer; border-radius: 0.5rem;
      padding: 0.4375rem 0.875rem; border: 1px solid var(--border);
      background: transparent; color: var(--text);
    }
    button.primary { background: var(--fill); border-color: var(--fill); color: var(--on-fill); }
    button.primary:hover { background: var(--fill-hover); border-color: var(--fill-hover); }
    button.later:hover { background: var(--track); }
    button:disabled { cursor: default; opacity: 0.6; }
    button:focus-visible, .card:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      .busy .fill { animation: none; inline-size: 100%; opacity: 0.5; }
    }
    @media (forced-colors: active) {
      .fill { background: Highlight; }
      .bar { border: 1px solid CanvasText; }
    }
  `;

  const existing = document.getElementById(HOST_ID);
  if (!card) {
    existing?.dispatchEvent(new Event("snapotter-update-gone"));
    existing?.remove();
    return;
  }

  const make = (tag, className, parent) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    parent.append(el);
    return el;
  };

  // WebView2 runs the page's beforeunload handlers before the shell can cancel
  // the navigation, and the web app asks "leave this page?" while there is
  // unsaved work. Nothing is being left, so for this moment the event can't
  // ask. Stopping the event instead wouldn't do: Chromium calls the window's
  // listeners in the order they were added, capturing or not.
  const signal = (url) => {
    const event = window.BeforeUnloadEvent?.prototype;
    if (event && !Object.hasOwn(event, "preventDefault")) {
      const returnValue = Object.getOwnPropertyDescriptor(event, "returnValue");
      Object.defineProperties(event, {
        preventDefault: { value() {}, configurable: true },
        returnValue: { get: () => "", set() {}, configurable: true },
      });
      setTimeout(() => {
        delete event.preventDefault;
        delete event.returnValue;
        if (returnValue) Object.defineProperty(event, "returnValue", returnValue);
      }, 500);
    }
    window.location.assign(url);
  };

  const build = () => {
    const host = document.createElement("div");
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: "open" });
    // A constructed sheet is not inline style, so no page policy blocks it.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    const box = make("section", "card", root);
    box.setAttribute("role", "region");
    box.tabIndex = -1;
    const status = make("div", "status", box);
    status.setAttribute("role", "status");
    make("p", "title", status);
    make("p", "detail", status);
    // Outside the live region: a figure that changes four times a second
    // would otherwise be read out every time.
    make("p", "amount", box);
    const bar = make("div", "bar", box);
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    make("div", "fill", bar);
    const actions = make("div", "actions", box);
    for (const action of ["later", "primary"]) {
      const button = make("button", action, actions);
      button.type = "button";
      button.dataset.action = action;
      button.addEventListener("click", () => {
        // A disabled button loses the keyboard's place; the card keeps it, so
        // Tab goes on to the next card's buttons.
        if (root.activeElement === button) box.focus({ preventScroll: true });
        // One press per card: the shell answers with the next one.
        for (const b of actions.children) b.disabled = true;
        signal(SIGNALS[action]);
      });
    }

    // The web app switches themes with a class on <html>; the setup page
    // follows the system.
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const theme = () => {
      const dark =
        host.dataset.theme === "page"
          ? document.documentElement.classList.contains("dark")
          : system.matches;
      box.classList.toggle("dark", dark);
    };
    const observer = new MutationObserver(theme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    system.addEventListener("change", theme);
    host.addEventListener("snapotter-update-theme", theme);
    host.addEventListener("snapotter-update-gone", () => {
      observer.disconnect();
      system.removeEventListener("change", theme);
    });
    // Pressing the card isn't a click outside the app's open dialog, nor a
    // key for its shortcuts.
    for (const type of ["pointerdown", "mousedown", "focusin", "keydown"]) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    // On <html>, not <body>: outside the app's own tree and the parts of the
    // page its dialogs hide from screen readers.
    document.documentElement.append(host);
    return host;
  };

  const host = existing ?? build();
  const root = host.shadowRoot;
  const find = (selector) => root.querySelector(selector);
  const box = find(".card");
  const focused = root.activeElement;

  host.dataset.kind = card.kind;
  host.dataset.theme = card.theme;
  host.dispatchEvent(new Event("snapotter-update-theme"));
  box.lang = card.lang;
  box.dir = card.dir;
  box.setAttribute("aria-label", card.label);

  const text = (el, value) => {
    if (el.textContent !== (value ?? "")) el.textContent = value ?? "";
    el.hidden = !value;
  };
  const running = card.progress !== null;
  const write = () => {
    text(find(".title"), card.title);
    text(find(".detail"), running ? null : card.detail);
  };
  // A live region only announces changes made after it is in the page.
  if (existing) write();
  else requestAnimationFrame(write);
  text(find(".amount"), running ? card.detail : null);

  const bar = find(".bar");
  bar.hidden = !running;
  bar.setAttribute("aria-label", card.title);
  const known = typeof card.progress === "number";
  bar.classList.toggle("busy", running && !known);
  if (known) {
    const percent = Math.round(Math.min(1, Math.max(0, card.progress)) * 100);
    bar.setAttribute("aria-valuenow", String(percent));
    find(".fill").style.inlineSize = `${percent}%`;
  } else {
    bar.removeAttribute("aria-valuenow");
    find(".fill").style.inlineSize = "";
  }

  for (const action of ["primary", "later"]) {
    const button = find(`[data-action="${action}"]`);
    text(button, card[action]);
    button.disabled = false;
  }
  find(".actions").hidden = !card.primary && !card.later;
  // The button someone just pressed went away; keep their place in the card.
  if (focused && focused !== box && focused.hidden) box.focus({ preventScroll: true });
};
