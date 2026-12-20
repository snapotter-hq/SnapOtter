// Called by the shell in the app's page after it uploaded the files the OS
// asked it to open to /api/v1/upload. Fetches each from its same-origin
// download URL, rebuilds File objects, and replays a drop on the matching
// tool page's dropzone (or the home upload list), so the existing drop
// handlers take them without any IPC.
(jobId, files) => {
  const fetchFiles = async () => {
    const out = [];
    for (const name of files) {
      const res = await fetch(
        `/api/v1/download/${encodeURIComponent(jobId)}/${encodeURIComponent(name)}`,
        { credentials: "same-origin" },
      );
      if (!res.ok) continue;
      const body = await res.arrayBuffer();
      const type = res.headers.get("content-type") || "";
      out.push(new File([body], name, { type }));
    }
    return out;
  };
  const drop = (dropped) => {
    const zone =
      document.querySelector('[data-testid="home-dropzone"]') ||
      document.querySelector("section.border-dashed");
    if (!zone) return false;
    const dataTransfer = new DataTransfer();
    for (const file of dropped) dataTransfer.items.add(file);
    if (dataTransfer.files.length === 0) return true;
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
    return true;
  };
  fetchFiles()
    .then((dropped) => {
      if (dropped.length === 0) return;
      let tries = 100;
      const tryDrop = () => {
        if (drop(dropped)) return;
        const input = document.querySelector("[data-search-input]");
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(input, "");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (--tries > 0) setTimeout(tryDrop, 100);
      };
      tryDrop();
    })
    .catch(() => {});
};
