import { shell } from "./tauri.js";

// Only the error's class and its place in this bundle go to the shell: a
// message can quote a path or a file name.
function report(name: string, line = 0, column = 0): void {
  shell.reportPageError(name, line, column).catch(() => {});
}

window.addEventListener("error", (event) => {
  // A failed image or script load has no error object and no line.
  if (!event.error && !event.lineno) return;
  const name = event.error instanceof Error ? event.error.name : "Error";
  report(name, event.lineno, event.colno);
});

window.addEventListener("unhandledrejection", () => report("UnhandledRejection"));
