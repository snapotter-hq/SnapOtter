# Telemetry event dictionary

Contributor reference for every analytics event SnapOtter can emit, what each carries, and where it fires. For the user-facing summary and opt-out steps, see the published [telemetry guide](apps/docs/guide/telemetry.md). For the privacy stance, see the in-app privacy policy.

Product analytics is on by default for every instance, with no first-run prompt. An admin can turn it off instance-wide under Settings > System > Privacy, and nothing is sent to PostHog or Sentry while it is off.

## Source of truth

The code is authoritative; this doc is the map. A drift test (`tests/unit/shared/telemetry-doc-drift.test.ts`) asserts every event name in `ANALYTICS_EVENTS` appears here, so add a row when you add an event.

- Event names: `packages/shared/src/analytics/events.ts` (`ANALYTICS_EVENTS`)
- Server property allowlist: `apps/api/src/lib/analytics-allowlist.ts`
- Client property allowlist: the `ALLOWED` map in `apps/web/src/lib/analytics.ts`
- Feedback enum values: `packages/shared/src/analytics/feedback.ts`

## Invariants

- Every event passes a strict per-event property allowlist before it leaves the process, on both the client and the server. Anything not listed is dropped, so filenames, tool settings, and free text cannot leak.
- We never send file names, paths, contents, OCR text, EXIF, extracted document text, or account identity. The single exception is feedback contact details (email, name, company), and only when the user ticks the contact-consent box.
- No IP address is stored. PostHog sees the IP address each request comes from, as any server does, and our PostHog project discards it instead of storing it ("Discard client IP data"). It runs after GeoIP, so browser events sent through the proxy still get the instance's approximate location. As a backstop in case the setting is ever switched off, server events and feedback set `$ip` to the placeholder `POSTHOG_IP_PLACEHOLDER` (`0.0.0.0`, in `packages/shared/src/analytics/proxy.ts`), and so do browser events when `SNAPOTTER_POSTHOG_PROXY=off`. PostHog only falls back to the connection's IP when `$ip` is empty.
- `instance_id` rides events as a property, not an `identify()` call. Events stay anonymous and person-less while still rolling up per instance.
- In the self-hosted app, autocapture and session replay are off. Exceptions go to Sentry, not PostHog. (Our own public sites run the opposite posture; see the last invariant.)
- One opt-out gate stops all egress: `analyticsEnabled()` on the server, the live `enabled` flag on the client, and a build-time bake (`SNAPOTTER_ANALYTICS=off`) that can strip it entirely. The reverse proxy honors it too: with analytics off, `/ingest` returns 204 and forwards nothing.
- Client analytics is first-party. The browser sends PostHog events to this instance's own origin (`/ingest`), which forwards them server-side to PostHog; ad blockers key on third-party hosts, so this keeps product analytics from being silently dropped. The proxy strips `cookie` and `authorization` before forwarding (no session leak to PostHog) and does not pass the browser IP on, so client events geolocate to the instance's egress IP, never an end user's. `SNAPOTTER_POSTHOG_PROXY=off` reverts to sending straight from the browser; those events carry the `$ip` placeholder, so they get no location at all. When a forward cannot reach PostHog, the failure is counted in `snapotter_posthog_proxy_upstream_errors_total` (by kind, on `GET /api/v1/metrics`) and logged once per kind per minute, so an operator can tell the proxy is dropping events without tailing raw warn noise. Upstream failures are deliberately kept out of Sentry and the app's error pipeline: an unreachable third party is operational, not an app bug. Server events (`posthog-node`) always go direct: a server never meets an ad blocker.
- The public sites (snapotter.com, docs.snapotter.com, demo.snapotter.com) are our own marketing and docs surfaces, not a user's instance, and they run two destinations and nothing else. The landing and docs run the full PostHog web SDK through the e.snapotter.com proxy: autocapture, session replay with inputs masked, heatmaps, dead clicks, web vitals, with a first-party cookie and no consent banner. Exception autocapture, surveys, product tours, and the conversations widget are pinned off, matching the features the privacy page discloses (decided on #793, disclosed on the landing privacy page, built once in `packages/shared/src/analytics/public-site.ts`). All three carry Cloudflare Web Analytics, cookieless and injected at the zone edge. The risk sits outside the repo, because Cloudflare zone features can add scripts at the edge without a commit, so every Pages deploy workflow ends by fetching the live page as a browser would and failing on any origin that isn't the page's own or allowlisted (`scripts/check-live-egress.mjs`); the landing and docs deploys also fail if the page they just shipped has no `posthog.init` call, because the key once went missing from a build for months without anything going red.

## Fleet test runtimes

Desktop fleet runtimes built by `docker/desktop/build-test-image.sh` take the committed baked-off `packages/shared/src/analytics/baked.ts` from `HEAD` by default, so an uncommitted edit to that file cannot turn analytics on and `POST /api/v1/config/analytics` reports analytics disabled even when the user leaves the first-run checkbox on. To exercise the analytics-on path, set both `SNAPOTTER_TEST_ANALYTICS_KEY` (simple identifier) and `SNAPOTTER_TEST_ANALYTICS_HOST` (plain `http://` or `https://` base URL, usually a local PostHog stub) when building the test image, or pass them through `docker/desktop/fleet-build-remote.sh`. `scripts/desktop/fleet-test-analytics.mjs` turns the pair into a baked-on PostHog config for that image only, with empty Sentry DSNs. `docker/Dockerfile`, the release workflows, and the desktop shell never read these variables, so a shipped image or bundle cannot be pointed at a different sink. The runtime opt-out gate and the `SNAPOTTER_TELEMETRY` kill switch still apply.

## Update notice

Not an event: a read. While `analyticsEnabled()` is true, the API evaluates the PostHog feature flag `latest-release` through its `posthog-node` client, with `instance_id` as the distinct id, `app_version` as a person property, and `sendFeatureFlagEvents: false`. The payload is `{"version": "X.Y.Z", "url": "<release link>"}`, validated by `parseLatestRelease()` in `packages/shared/src/latest-release.ts` (the URL must point at the GitHub releases page, snapotter.com, or docs.snapotter.com). The answer is cached for six hours, 30 minutes after a failed lookup. `GET /api/v1/admin/latest-release` (`settings:write`) hands it to the web app, which shows admins a dismissible notice when the version is newer than `APP_VERSION`. The browser never evaluates flags: `advanced_disable_feature_flags` stays on for the reasons in `apps/web/src/lib/analytics.ts` (#2216). The desktop app (`deploy_mode` `desktop`) never shows the notice or makes the lookup: its shell handles updates and pins the runtime version, so a new image release isn't an update there yet.

### Desktop update checks

Not an event and not behind the analytics gate: the one network call the desktop shell makes on its own. A plain `GET https://dl.snapotter.com/latest.json` (no cookies, no instance id, no query string; the user agent names the updater plugin and its version) a minute after launch and then once a day, from Rust (`apps/desktop/src-tauri/src/updater.rs`), not the page. It has its own setting, "Check for Updates Automatically" in the app menu, on by default and independent of the analytics opt-out (stored as `check_updates` in `shell.json`). With it off, the shell only checks when the user picks "Check for Updates…". Downloading an update needs the user's yes, and the bundle must carry a release-key signature bound to its version. A build without `docker/desktop/release-keys.json` never checks, and neither does any test build: only a release build (`SNAPOTTER_RELEASE_BUILD=1`) embeds the release keys and updater endpoint.

## Server events

Emitted from `apps/api` through `trackEvent()`; properties are filtered by `analytics-allowlist.ts`. `trackEvent()` also adds `app_version` (the build's version) to every event below, so failures and installs can be split by release, and `instance_id` as a property when the instance row exists, so fleet rollups include server events. Both are added after the opt-out gate, so an opted-out instance sends nothing.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `instance_started` | Once per boot | `arch`, `os_platform`, `deploy_mode` (`embedded`, `external`, `native` or `desktop`), `gpu_present`, `app_version`. The desktop app adds what its shell reports about the computer, because `os_platform` there is always the runtime's `linux`: `host_os` (`win32`, `darwin` or `linux`), `install_format` (`exe-nsis`, `dmg`, `appimage` or `deb`), `runtime_backend` (`wsl2`, `vz-vfkit` or `bwrap`), `host_ram_gb` and `host_cpus` as whole numbers, and `host_free_disk_gb` as the lower edge of a bucket (0, 10, 25, 50, 100, 250, 500, 1000 or 2000 GB) |
| `auth_login` | A login succeeds | `method` (`password` or `oidc`) |
| `auth_login_failed` | A login attempt fails | `method` (`password` or `oidc`) |
| `tool_used` | A tool job finishes (once per job: an attempt that will be retried sends nothing) | `tool_id`, `status`, `duration_ms`, `category`, `is_ai_tool`, `is_batch`, `input_format`, `output_format`, `bytes_in`, `bytes_out`, `execution_hint`, `error_code`, `error_kind`, `step` (only on Passport Photo's analyze, a stage of a run rather than a run, so run counts filter on `step` not being set) |
| `pipeline_executed` | A pipeline run finishes | `step_count`, `tool_ids`, `is_batch` (true for per-file pipeline batch children), `file_count`, `duration_ms`, `status`, `error_code` (failing step machine code when present) |
| `ai_bundle_action` | An AI bundle install starts, succeeds, or fails, or a bundle is uninstalled, reset, or imported | `bundle_id`, `action` (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), `duration_ms` (0 for `install_started`), `error_kind` (only on `install_failed`, from the closed `AI_INSTALL_ERROR_KINDS` list: `oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`; the raw installer message never leaves the server) |

### Feedback events

Both ride `POST /api/v1/feedback` and go through `cleanFeedbackProperties()`, a cleaner separate from the allowlist above. Enum values live in `feedback.ts`.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `feedback_submitted` | A user submits genuine feedback (nav button, tool result, failed job, search miss, admin installer card) | `source`, `sentiment`, `feedback_type`, `message`, `survey_id`, `prompt_variant`, `tool_id`, `search_query`, `job_status`, `error_category`, `contact_ok`, and, only with consent, `contact_email` / `contact_name` / `company` |
| `onboarding_survey_submitted` | A user completes the onboarding usage survey (`source: onboarding`) | `usage_type`, `prior_tool`, `selfhost_motivation`, `discovery_source`, `survey_id`, `prompt_variant` |

The onboarding survey is a profiling questionnaire, not feedback, so it gets its own event. Splitting the two keeps onboarding responses from swamping feedback metrics.

## Client events

Emitted from `apps/web` through `track()`; properties are filtered by the `ALLOWED` map in `analytics.ts`.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `tool_opened` | A tool page opens | `tool_id`, `category`, `modality` |
| `file_added` | Files are added (cutover 2026-10-25, #1160: carries `tool_id` when added on a tool page, including `collage`) | `tool_id`, `file_count` |
| `tool_started` | Processing starts (cutover 2026-10-25, #1160: covers all 243 tools, including the 22 custom-lifecycle tools and `compare` that previously bypassed `useToolProcessor`) | `tool_id`, `is_batch`, `file_count` |
| `batch_processed` | A batch run finishes, including a run the client gave up on because the server never confirmed it | `tool_id`, `file_count`, `total_bytes` (sum of the input file sizes), `status` (`completed`, `failed`, or `canceled`; canceled means the server acknowledged a cancel request during the run, even if every file had already finished), `reason` (absent on completed runs; `canceled` on canceled runs; on failed runs the path that ended the run: the server's error `code` when the response carried one, e.g. `workspace-cap`, otherwise `http-<status>`, `socket`, `timeout`, `all-files-failed`, `server-failed`, `no-durable-result`, `download-<status>`, `download-failed`, `unzip-failed`, `settle-failed`, `bad-file-results`, `unconfirmed`, `start-failed`, `frame-handling-failed`) |
| `result_downloaded` | A result is downloaded | `tool_id` |
| `result_saved` | A result is saved to the library | `tool_id` |
| `search` | A tool search runs | `results_count`, `clicked_tool_id` |
| `tool_client_error` | The React error boundary catches a crash | `error_name` |
| `ai_bundle_prompted` | An AI install prompt is shown | `bundle_id` |
| `ai_bundle_requested` | A user without settings:write opens a tool whose AI bundle is not installed | `bundle_id`, `tool_id` |
| `editor_opened` | The image editor opens | none |
| `editor_tool_used` | An editor tool is selected | `editor_tool` |
| `editor_exported` | An editor export attempt ends: the file reached the browser's download, or the export failed | `output_format`, `status` (`completed` or `failed`), `reason` (absent on completed exports; on failed ones `no-context` when the browser couldn't back or encode the canvas, `tainted` for a cross-origin image, `no-stage`, `server-convert` when the server refused or failed the conversion or couldn't be reached, `server-pending` when a queued conversion timed out or the dialog closed before it finished, `download`, or `bug`) |
| `pdf_editor_opened` | A PDF opens in the PDF editor | `source` (`nav`, `files`, `result`, `tool`, `draft`, or `direct`) |
| `pdf_editor_tool_used` | A PDF editor tool is selected | `pdf_editor_tool` (a fixed set of tool ids, never free text) |
| `pdf_editor_saved` | A PDF editor save attempt ends | `outcome` (`ok` or `failed`), `destination` (`download`, `library`, `print`, or `signed`) |
| `pipeline_opened` | The Automate page opens | none |
| `pipeline_step_added` | A step is added to a pipeline | `tool_id` |
| `pipeline_saved` | A pipeline is saved | `step_count` |
| `pipeline_template_selected` | A pipeline template is picked | `template_id` |
| `starter_job_clicked` | A tool in the first-run "Getting Started" block on the home page is opened | `tool_id` |
| `tool_suggestion_clicked` | A next-tool chip on a finished result is clicked | `source_tool_id`, `target_tool_id` |
| `home_file_dropped` | Files are dropped or selected on the home page start-from-a-file dropzone | `file_count`, `input_format`, `suggestion_count` |
| `home_tool_suggestion_clicked` | A suggested tool from the home page dropzone is clicked | `tool_id`, `intent`, `file_count` |
| `automation_prompt_shown` | The review panel offers to keep a chained tool sequence as an automation (two or more handoffs in the session) | `step_count` |
| `automation_prompt_accepted` | The offer is accepted and the chained steps open in Automate | `step_count` |
| `sponsor_clicked` | The sponsor link is clicked | none |
| `feedback_prompt_shown` | A feedback surface becomes visible (usage survey, per-job prompt, admin install card, nav dialog, search miss) | `source`, `survey_id`, `prompt_variant` |
| `feedback_prompt_dismissed` | A feedback surface is dismissed without submitting | `source`, `survey_id`, `prompt_variant`, `dismiss_kind` (`close`, `dont_ask_again`, or `snooze`) |
| `tool_run_degraded` | A run's sync HTTP response died after the upload finished and the client fell back to the async SSE path instead of failing the job (#750, #766). High volume on one instance means a reverse proxy is killing sync waits; the fallback hides that from users, so this event is the only operator-visible signal | `tool_id` (pipeline runs report `pipeline`), `is_batch`, `trigger` (`socket`, `timeout`, or `http-<status>` for an intermediary's 5xx with a non-JSON body: `http-502` and `http-504` from nginx, `http-524` from Cloudflare's 100 s origin limit), `had_evidence` |

### SDK-generated events

posthog-js also captures `$pageview` and `$pageleave` on route changes, plus `$web_vitals`. It also attaches session-entry and initial-URL properties (`$session_entry_url`, `$session_entry_referrer`, `$initial_*`) to every event. These skip the `track()` allowlist, so the `before_send` hook is the boundary for them. It strips query strings and fragments from every URL property, and deletes campaign parameters (`utm_*`, `gclid`, and the other ad-click ids) wherever posthog-js puts them, top-level or as `$session_entry_*` or `$initial_*` copies.
