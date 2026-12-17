// The server withholds job history, restore, and cancellation together on a
// restricted no-login instance (#6115). useAuth publishes the flag here so the
// processor hooks and background cancel helpers can skip calls without reading
// auth state through React.
let jobHistoryEnabled = true;

export function setJobHistoryEnabled(enabled: boolean): void {
  jobHistoryEnabled = enabled;
}

export function isJobControlAvailable(): boolean {
  return jobHistoryEnabled;
}
