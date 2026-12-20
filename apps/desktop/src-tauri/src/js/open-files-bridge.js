// Called by the shell in the app's page after it uploaded the files the OS
// asked it to open to /api/v1/upload. Fetches each from its same-origin
// download URL, rebuilds File objects, and replays a drop on the matching
// tool page's dropzone, its page-level drop container, or the home upload
// list. On failure it shows the shell's localized error message in the page,
// because the runtime origin has no IPC to report back to the shell.
(files, errorMessage) => {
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
  const findDropTarget = () =>
    document.querySelector('[data-testid="home-dropzone"]') ||
    document.querySelector("section.border-dashed") ||
    document.querySelector("main#main-content > div.h-full");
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
  const drop = (dropped) => {
    const zone = findDropTarget();
    if (!zone) return "retry";
    const dataTransfer = new DataTransfer();
    for (const file of dropped) dataTransfer.items.add(file);
    if (dataTransfer.files.length === 0) {
      console.error("snapotter: the page refused synthetic File objects");
      showError();
      return "error";
    }
    for (const type of ["dragenter", "dragover", "drop"]) {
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
      zone.dispatchEvent(event);
    }
    return "ok";
  };
  fetchFiles()
    .then(({ out, failed }) => {
      if (out.length === 0) {
        console.error("snapotter: no opened file could be fetched");
        showError();
        return;
      }
      let tries = 100;
      const tryDrop = () => {
        const result = drop(out);
        if (result === "ok") {
          if (failed > 0) showError();
          return;
        }
        if (result === "error") return;
        const input = document.querySelector("[data-search-input]");
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(input, "");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (--tries > 0) setTimeout(tryDrop, 100);
        else {
          console.error("snapotter: no dropzone found for opened files");
          showError();
        }
      };
      tryDrop();
    })
    .catch((err) => {
      console.error("snapotter: opened-files bridge failed", err);
      showError();
    });
};
