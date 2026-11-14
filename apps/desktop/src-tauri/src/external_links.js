// Injected into the shell's one window (app.rs). A target=_blank link or a
// window.open call to a web URL becomes a same-window navigation instead, so
// it reaches the navigation handler, which keeps the app's own pages in the
// window, sends other web pages to the system browser and refuses the rest.
// The new-window path can't be relied on: on macOS and Linux a click on a
// target=_blank link never reaches the shell's new-window handler at all.
// It talks to nothing native: the runtime's origin has no IPC by design.
((window, document) => {
  const isWeb = (url) => url.protocol === "http:" || url.protocol === "https:";
  const resolve = (href) => {
    try {
      return new URL(href, document.baseURI);
    } catch {
      return null;
    }
  };
  const opensNewWindow = (target) =>
    target !== "" && !["_self", "_top", "_parent"].includes(target.toLowerCase());

  // Bubble phase on the document, so the page's own handlers run first and
  // a link they cancel stays cancelled.
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const start = event.target;
    const a = start && typeof start.closest === "function" ? start.closest("a[href]") : null;
    if (!a || !opensNewWindow(a.target) || a.hasAttribute("download")) return;
    const url = resolve(a.href);
    if (!url || !isWeb(url)) return;
    event.preventDefault();
    window.location.assign(url.href);
  });

  const open = window.open;
  window.open = function (href, target, ...rest) {
    const url = href === undefined || href === "" ? null : resolve(String(href));
    if (url && isWeb(url) && (target === undefined || opensNewWindow(String(target)))) {
      window.location.assign(url.href);
      return null;
    }
    return open.call(this, href, target, ...rest);
  };
})(window, document);
