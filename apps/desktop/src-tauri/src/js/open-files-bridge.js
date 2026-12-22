// Called by the shell in the app's page after it uploaded the files the OS
// asked it to open to /api/v1/upload. Fetches each from its same-origin
// download URL, rebuilds File objects, and replays a drop on the matching
// tool page's dropzone or page-level drop container, or the home upload list.
// It sets a completion marker in the URL fragment once the page has kept the
// files, so the shell can wait before moving to another route, and shows the
// shell's localized error message in the page on failure because the runtime
// origin has no IPC.
(files, errorMessage, marker) => {
  // Page drop handlers record "accepted" or "rejected" here once they decide
  // whether to take the files. preventDefault() alone is not acceptance:
  // handlers call it before checking whether intake is allowed.
  const DROP_RESULT_PROPERTY = "snapotterOpenDropResult";
  // The page comes from the runtime, which can be older than this shell.
  // Runtimes up to 2.4.0-r1 never mark a drop and don't carry this meta tag;
  // there preventDefault() is the only sign that a handler took the drop.
  // Waiting for a mark would add the same files again on every retry.
  const marksDrops = document.querySelector('meta[name="snapotter-drop-result"]') !== null;
  let signaled = false;
  const signal = (ok) => {
    if (signaled) return;
    signaled = true;
    try {
      const base = String(marker || "snapotter-open");
      window.location.hash = `${base}-${ok ? "ok" : "error"}`;
    } catch (_) {}
  };
  const showError = () => {
    const message = errorMessage || "Couldn't open the file";
    const existing = document.getElementById("snapotter-open-error");
    if (existing) existing.remove();
    const box = document.createElement("div");
    box.id = "snapotter-open-error";
    box.setAttribute("role", "alert");
    box.textContent = message;
    box.style.cssText =
      "position:fixed;left:50%;bottom:1.5rem;transform:translateX(-50%);z-index:2147483647;max-width:min(32rem,calc(100vw - 2rem));padding:0.75rem 1rem;border-radius:0.5rem;background:#1f1f1f;color:#fff;font:14px/1.4 system-ui,sans-serif;white-space:pre-line;box-shadow:0 4px 16px rgba(0,0,0,0.3)";
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 10000);
  };
  const findDropTargets = () => {
    const seen = new Set();
    const out = [];
    for (const selector of [
      '[data-testid="home-dropzone"]',
      "section.border-dashed",
      '[data-testid="tool-page-drop"]',
      "main#main-content > div.h-full",
    ]) {
      for (const element of document.querySelectorAll(selector)) {
        if (!seen.has(element)) {
          seen.add(element);
          out.push(element);
        }
      }
    }
    return out;
  };
  const fetchFiles = async () => {
    const out = [];
    let failed = 0;
    for (const entry of files) {
      const jobId = typeof entry === "string" ? entry : entry.jobId;
      const name = typeof entry === "string" ? entry : entry.name;
      try {
        const res = await fetch(
          `/api/v1/download/${encodeURIComponent(jobId)}/${encodeURIComponent(name)}`,
          { credentials: "same-origin" },
        );
        if (!res.ok) {
          failed += 1;
          continue;
        }
        const body = await res.arrayBuffer();
        const type = res.headers.get("content-type") || "";
        out.push(new File([body], name, { type }));
      } catch (_) {
        failed += 1;
      }
    }
    return { out, failed };
  };
  // Whether the page holds the files now. The page can take a drop and lose
  // it: a tool page empties its file list once after it mounts, so a drop
  // that lands between the dropzone appearing and that reset is wiped. A
  // tool page's empty dropzone goes away while it has files; the home upload
  // list keeps its zone and lists them by name. One name is enough: the page
  // takes a set in one go, and reports a file it left out (too large) itself.
  const filesShown = (dropped) => {
    const home = document.querySelector('[data-testid="home-dropzone"]');
    if (!home && !document.querySelector("section.border-dashed")) return true;
    const elements = [...(home || document).querySelectorAll("*")];
    return dropped.some((file) => elements.some((el) => el.textContent === file.name));
  };
  const makeEvent = (type, dataTransfer) => {
    let event;
    try {
      event = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer,
      });
    } catch (_) {
      event = new Event(type, { bubbles: true, cancelable: true, composed: true });
    }
    if (event.dataTransfer !== dataTransfer) {
      Object.defineProperty(event, "dataTransfer", { value: dataTransfer, configurable: true });
    }
    return event;
  };
  const drop = (dropped) => {
    const targets = findDropTargets();
    if (targets.length === 0) return "retry";
    let rejected = false;
    for (const zone of targets) {
      const dataTransfer = new DataTransfer();
      for (const file of dropped) dataTransfer.items.add(file);
      if (dataTransfer.files.length === 0) {
        console.error("snapotter: the page refused synthetic File objects");
        return "error";
      }
      let dropEvent = null;
      for (const type of ["dragenter", "dragover", "drop"]) {
        const event = makeEvent(type, dataTransfer);
        zone.dispatchEvent(event);
        if (type === "drop") dropEvent = event;
      }
      const result = dropEvent?.[DROP_RESULT_PROPERTY];
      if (result === "accepted") return "ok";
      if (result === "rejected") rejected = true;
      else if (!marksDrops && dropEvent?.defaultPrevented) return "ok";
    }
    // A target may have no mounted handler yet; retry until one exists. If a
    // mounted handler explicitly turned the files down, stop and show why.
    return rejected ? "error" : "retry";
  };
  fetchFiles()
    .then(({ out, failed }) => {
      if (out.length === 0) {
        console.error("snapotter: no opened file could be fetched");
        showError();
        signal(false);
        return;
      }
      let tries = 100;
      // Each new drop is a new list to the page (it may start previews), so
      // stop repeating it after a few and only wait for the files to show.
      let drops = 0;
      let shown = 0;
      const checkKept = () => {
        if (filesShown(out)) {
          shown += 1;
          if (shown < 3) {
            setTimeout(checkKept, 100);
            return;
          }
          if (failed > 0) showError();
          signal(true);
          return;
        }
        shown = 0;
        if (--tries <= 0) {
          console.error("snapotter: the page did not keep the opened files");
          showError();
          signal(false);
          return;
        }
        // The page is empty, and an empty page replaces its list on a drop,
        // so dropping again can't add the files twice.
        if (drops < 5) tryDrop();
        else setTimeout(checkKept, 100);
      };
      const tryDrop = () => {
        const result = drop(out);
        if (result === "ok") {
          drops += 1;
          setTimeout(checkKept, 100);
          return;
        }
        if (result === "error") {
          showError();
          signal(false);
          return;
        }
        const input = document.querySelector("[data-search-input]");
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(input, "");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (--tries > 0) setTimeout(tryDrop, 100);
        else {
          console.error("snapotter: no drop target accepted the opened files");
          showError();
          signal(false);
        }
      };
      tryDrop();
    })
    .catch((err) => {
      console.error("snapotter: opened-files bridge failed", err);
      showError();
      signal(false);
    });
};
