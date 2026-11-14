// Linux only, an initialization script. WebKitGTK 2.52 hands a paste of an
// image an empty clipboardData (fixed upstream in
// https://webkit.org/b/325114), but the async clipboard API still reads it
// during the paste. This re-fires the paste with the image as a File, so the
// page's own paste handlers see what Chromium and Safari would give them.
(() => {
  window.addEventListener(
    "paste",
    (event) => {
      // Only the user's own paste: never a page's synthetic one, and never
      // the replay below.
      if (!event.isTrusted) return;
      const data = event.clipboardData;
      if (!data || data.types.length > 0 || !navigator.clipboard?.read) return;
      const target = event.target;
      navigator.clipboard
        .read()
        .then(async (items) => {
          const dataTransfer = new DataTransfer();
          for (const item of items) {
            const type = item.types.find((t) => t.startsWith("image/"));
            if (!type) continue;
            const blob = await item.getType(type);
            const ext = type.slice("image/".length).replace(/[^a-z0-9]/g, "") || "png";
            dataTransfer.items.add(new File([blob], `image.${ext}`, { type }));
          }
          if (dataTransfer.files.length === 0) return;
          const replay = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            composed: true,
            clipboardData: dataTransfer,
          });
          (target ?? document).dispatchEvent(replay);
        })
        .catch(() => {});
    },
    true,
  );
})();
