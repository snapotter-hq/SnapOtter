// Asks the web app's editor to write its recovery copy now, and says whether
// it has. The shell calls this over and over just before it takes the page
// away (leave_guard.rs), until the answer isn't "pending" or its time is up.
//
// The editor saves when the page is hidden, so the shell sends it that event.
// It writes the pictures to IndexedDB first and this localStorage record
// last, stamped with the time the save began. A record stamped at or after
// `since` therefore proves that everything up to `since` is stored. An older
// save can still be running when the first event arrives, which makes the
// editor ignore it, so the event is sent again on every call.
(since) => {
  try {
    const [page] = window.location.pathname.toLowerCase().split("/").filter(Boolean);
    if (page !== "editor") return "clean";
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    if (!leave.defaultPrevented) return "clean";
    const saved = JSON.parse(window.localStorage.getItem("snapotter-editor-autosave") ?? "null");
    if (saved?.timestamp >= since) return "saved";
    window.dispatchEvent(new Event("pagehide"));
    return "pending";
  } catch {
    return "unknown";
  }
};
