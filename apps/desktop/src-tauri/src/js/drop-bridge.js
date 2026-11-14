// Linux only. WebKitGTK gives an HTML5 drop of OS files no File objects
// (https://webkit.org/b/271957), so the shell takes the native drop and runs
// this in the app's page with the drop point in CSS pixels and a one-time
// marker. The shell answers only a chooser whose accept is exactly that
// marker, with the dropped paths alone, and the drop is replayed where it
// landed so the page's own handlers take the files.
(x, y, marker) => {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = marker;
  // Attached while the chooser is open: WebKit can collect a detached input
  // before its change event fires (the web app's openFileInput does the same).
  input.hidden = true;
  const detach = () => input.remove();
  input.addEventListener("cancel", detach, { once: true });
  input.addEventListener(
    "change",
    () => {
      detach();
      const dataTransfer = new DataTransfer();
      for (const file of input.files ?? []) dataTransfer.items.add(file);
      if (dataTransfer.files.length === 0) return;
      const target = document.elementFromPoint(x, y) ?? document.body;
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: x,
            clientY: y,
            dataTransfer,
          }),
        );
      }
    },
    { once: true },
  );
  document.body.appendChild(input);
  input.click();
};
