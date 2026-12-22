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
- One opt-out gate stops all egress: `analyticsEnabled()` on the server, the live `enabled` flag on the client, and a build-time bake (`SNAPOTTER_ANALYTICS=off`) that can strip it entirely. The same `SNAPOTTER_ANALYTICS=off` spelling works at runtime as a kill switch (alongside `SNAPOTTER_TELEMETRY=off` and `ANALYTICS_ENABLED=false`), and the published Compose files forward it to the container. The reverse proxy honors it too: with analytics off, `/ingest` returns 204 and forwards nothing.
- Client analytics is first-party. The browser sends PostHog events to this instance's own origin (`/ingest`), which forwards them server-side to PostHog; ad blockers key on third-party hosts, so this keeps product analytics from being silently dropped. The proxy strips `cookie` and `authorization` before forwarding (no session leak to PostHog) and does not pass the browser IP on, so client events geolocate to the instance's egress IP, never an end user's. `SNAPOTTER_POSTHOG_PROXY=off` reverts to sending straight from the browser; those events carry the `$ip` placeholder, so they get no location at all. When a forward cannot reach PostHog, the failure is counted in `snapotter_posthog_proxy_upstream_errors_total` (by kind, on `GET /api/v1/metrics`) and logged once per kind per minute, so an operator can tell the proxy is dropping events without tailing raw warn noise. Upstream failures are deliberately kept out of Sentry and the app's error pipeline: an unreachable third party is operational, not an app bug. Server events (`posthog-node`) always go direct: a server never meets an ad blocker.
- The public sites (snapotter.com, docs.snapotter.com, demo.snapotter.com) are our own marketing and docs surfaces, not a user's instance, and they run two destinations and nothing else. The landing and docs run the full PostHog web SDK through the e.snapotter.com proxy: autocapture, session replay with inputs masked, heatmaps, dead clicks, web vitals, with a first-party cookie and no consent banner. Exception autocapture, surveys, product tours, and the conversations widget are pinned off, matching the features the privacy page discloses (decided on #793, disclosed on the landing privacy page, built once in `packages/shared/src/analytics/public-site.ts`). All three carry Cloudflare Web Analytics, cookieless and injected at the zone edge. The risk sits outside the repo, because Cloudflare zone features can add scripts at the edge without a commit, so every Pages deploy workflow ends by fetching the live page as a browser would and failing on any origin that isn't the page's own or allowlisted (`scripts/check-live-egress.mjs`); the landing and docs deploys also fail if the page they just shipped has no `posthog.init` call, because the key once went missing from a build for months without anything going red.

## Fleet test runtimes

Desktop fleet runtimes built by `docker/desktop/build-test-image.sh` take the committed baked-off `packages/shared/src/analytics/baked.ts` from `HEAD` by default, so an uncommitted edit to that file cannot turn analytics on and `POST /api/v1/config/analytics` reports analytics disabled even when the user leaves the first-run checkbox on. To exercise the analytics-on path, set both `SNAPOTTER_TEST_ANALYTICS_KEY` (simple identifier) and `SNAPOTTER_TEST_ANALYTICS_HOST` (plain `http://` or `https://` base URL, usually a local PostHog stub) when building the test image, or pass them through `docker/desktop/fleet-build-remote.sh`. `scripts/desktop/fleet-test-analytics.mjs` turns the pair into a baked-on PostHog config for that image only, with empty Sentry DSNs. `docker/Dockerfile`, the release workflows, and release builds of the desktop shell never read these variables, so a shipped image or app cannot be pointed at a different sink. A shell built for the fleet (Cargo feature `fleet-test`) has its own three, read when it starts: `SNAPOTTER_TEST_SENTRY_DSN`, `SNAPOTTER_TEST_POSTHOG_HOST`, and `SNAPOTTER_TEST_POSTHOG_KEY`. Its reports are marked with the environment `test`. Any other shell build that isn't a release has no address to report to. The runtime opt-out gate and the `SNAPOTTER_TELEMETRY` kill switch still apply.

## Update notice

Not an event: a read. While `analyticsEnabled()` is true, the API evaluates the PostHog feature flag `latest-release` through its `posthog-node` client, with `instance_id` as the distinct id, `app_version` as a person property, and `sendFeatureFlagEvents: false`. The payload is `{"version": "X.Y.Z", "url": "<release link>"}`, validated by `parseLatestRelease()` in `packages/shared/src/latest-release.ts` (the URL must point at the GitHub releases page, snapotter.com, or docs.snapotter.com). The answer is cached for six hours, 30 minutes after a failed lookup. `GET /api/v1/admin/latest-release` (`settings:write`) hands it to the web app, which shows admins a dismissible notice when the version is newer than `APP_VERSION`. The browser never evaluates flags: `advanced_disable_feature_flags` stays on for the reasons in `apps/web/src/lib/analytics.ts` (#2216). The desktop app (`deploy_mode` `desktop`) never shows the notice or makes the lookup: its shell handles updates and pins the runtime version, so a new image release isn't an update there yet.

### Desktop update checks

Not an event, and the only request the desktop shell makes for itself outside the analytics gate (downloads need a yes, and its own events and crash reports, below, are inside the gate). A plain `GET https://dl.snapotter.com/latest.json` (no cookies, no instance id, no query string; the user agent names the updater plugin and its version) a minute after launch and then once a day, from Rust (`apps/desktop/src-tauri/src/updater.rs`), not the page. Its outcome is then reported as `desktop_update_checked` / `desktop_update_action` only while analytics is on. It has its own setting, "Check for Updates Automatically" in the app menu, on by default and independent of the analytics opt-out (stored as `check_updates` in `shell.json`). With it off, the shell only checks when the user picks "Check for Updates…". Downloading an update needs the user's yes, and the bundle must carry a release-key signature bound to its version. A build without `docker/desktop/release-keys.json` never checks, and neither does any test build: only a release build (`SNAPOTTER_RELEASE_BUILD=1`) embeds the release keys and updater endpoint.

## Server events

Emitted from `apps/api` through `trackEvent()`; properties are filtered by `analytics-allowlist.ts`. `trackEvent()` also adds `app_version` (the build's version), `deploy_mode`, and `instance_id` (when the instance row exists) to every event below, so failures, installs, and usage can be split by release, install type, and instance. All three are added after the opt-out gate, so an opted-out instance sends nothing; feedback events carry the same three. In the desktop app it also adds `host_os`, `install_format`, and `runtime_backend` to every event below, so tool failures can be split by the user's real operating system. Desktop runtimes up to 2.4.0-r1 only send those on `instance_started`; for their other events, join on `instance_id`. `instance_started` fires once per boot (and again if an admin re-enables analytics), so count distinct `instance_id`s per window for install-base adoption rather than raw event volume, which boot loops inflate.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `instance_started` | Once per boot | `arch`, `os_platform`, `deploy_mode` (`embedded`, `external`, `native` or `desktop`), `gpu_present`, `app_version`. The desktop app adds what its shell reports about the computer, because `os_platform` there is always the runtime's `linux`: `host_os` (`win32`, `darwin` or `linux`), `host_arch` (`arm64` or `amd64`, the host CPU as the shell sees it, so an emulated runtime stays visible), `install_format` (`exe-nsis`, `dmg`, `appimage` or `deb`), `runtime_backend` (`wsl2`, `vz-vfkit` or `bwrap`), `host_ram_gb` and `host_cpus` as whole numbers, and `host_free_disk_gb` as the lower edge of a bucket (0, 10, 25, 50, 100, 250, 500, 1000 or 2000 GB) |
| `auth_login` | A login succeeds | `method` (`password` or `oidc`) |
| `auth_login_failed` | A login attempt fails | `method` (`password` or `oidc`), `reason` (password failures only, from the closed set: `bad_credentials`, `sso_enforced`, `disabled`, `rate_limited`, `mfa`, `policy_unavailable`, `other`; unknown user and wrong password share `bad_credentials` so the event is not an account-enumeration oracle) |
| `tool_used` | A tool job finishes (once per job: an attempt that will be retried sends nothing) | `tool_id`, `status`, `duration_ms`, `category`, `is_ai_tool`, `is_batch`, `input_format`, `output_format`, `bytes_in`, `bytes_out`, `execution_hint`, `error_code` (lowercase machine code), `error_kind`, `step` (only on Passport Photo's `analyze`, a stage of a run rather than a run, so run counts filter on `step` not being set) |
| `pipeline_executed` | A pipeline run finishes | `step_count`, `tool_ids`, `is_batch` (true for per-file pipeline batch children), `file_count`, `duration_ms`, `status`, `error_code` (failing step machine code when present, normalized to lowercase) |
| `ai_bundle_action` | An AI bundle install starts, succeeds, or fails, or a bundle is uninstalled, reset, or imported | `bundle_id`, `action` (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), `duration_ms` (0 for `install_started`), `error_kind` (only on `install_failed`, from the closed `AI_INSTALL_ERROR_KINDS` list: `oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`; the raw installer message never leaves the server) |

## Desktop shell events

The desktop app (`deploy_mode` `desktop`) reports its launches, setup, boot, prerequisite, and update lifecycle. A release build sends these events straight to PostHog (`apps/desktop/src-tauri/src/telemetry.rs`), so a setup that never gets as far as a running engine is still counted. They follow the same rules as the engine's: `$ip` is the placeholder `0.0.0.0`, geo lookup is off, and no person profile is made. A build with no PostHog address uses `POST /api/v1/desktop/events` on the runtime's loopback port instead. That route is inert outside desktop mode, sits behind the per-launch desktop token, attaches the validated host facts, and forwards through `trackEvent()`. An event takes one route or the other, never both, and carries a fixed uuid and timestamp so PostHog can drop a repeat if the app stops between sending an event and forgetting it.

Events wait in memory and in `pending-telemetry.json` (at most 64) under the shell's private data root until they are accepted. Properties are fixed enums and identifier-shaped codes and versions; no paths, file names, messages, or raw updater errors are sent.

Every event sent straight to PostHog also carries `host_arch`, `os_version` (such as `10.0.26100`, `14.5` or `ubuntu-24.04`), `webview_version`, `shell_version`, and `engine_version`, the runtime version this app is built to use.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `desktop_launched` | The app opens. Release builds only; the engine's route does not know it | `first_run` (true on the first launch of an install), `previous_exit` (`none`, `clean`, `crash`, `killed`, `reboot`, `update`), `host_os`, `install_format`, `runtime_backend` |
| `desktop_setup_started` | A setup or boot attempt starts | `trigger` (`setup`, `upgrade`, `launch`, `retry`, `wake`), `wsl_status` (`ready`, `unsupported_arm`, `missing_virt`, `missing_wsl`; Windows only), `host_os`, `install_format`, `runtime_backend` |
| `desktop_setup_completed` | A setup or boot attempt reaches Ready | `trigger`, `duration_ms`, `host_os`, `install_format`, `runtime_backend` |
| `desktop_setup_failed` | A setup or boot attempt fails, including a runtime crash or a disk-low stop | `failed_stage` (`prereq`, `download`, `verify_sig`, `extract`, `vm_boot`, `health_timeout`, `disk_low`), `error_code` (fixed snake_case code), `trigger` and `duration_ms` when a matching `desktop_setup_started` was active, `host_os`, `install_format`, `runtime_backend` |
| `desktop_prereq_action` | A prerequisite card action ends | `prereq` (`apparmor_policy`, `wsl_install`, `wsl_memory`, `wsl_update`, `wsl_reboot`, `blocked`), `outcome` (`completed`, `reboot_required`, `declined`, `failed`), `error_code` on failure, `host_os`, `install_format`, `runtime_backend` |
| `desktop_update_checked` | An update check finishes or a build cannot check | `trigger` (`auto`, `manual`), `result` (`up_to_date`, `available`, `failed`, `unavailable`), `target_version` when a signed newer version is offered, `host_os`, `install_format`, `runtime_backend` |
| `desktop_update_action` | An update download or install attempt ends, or the user declines an offer | `action` (`declined`, `download_started`, `download_completed`, `download_failed`, `install_started`, `install_completed`, `install_failed`), `target_version`, `host_os`, `install_format`, `runtime_backend` |

The updater's network call itself (`GET https://dl.snapotter.com/latest.json`) stays outside the analytics gate and carries no identifier (see below); only its outcome is reported as one of the events above, and only while analytics is on. A `desktop_setup_started` attempt stays open across a prerequisite or port-busy card and resumes without a duplicate, so one flow emits one started and one terminal event. Failures outside an active attempt (early shell startup errors, a runtime crash after Ready, or a disk-low stop after Ready) emit `desktop_setup_failed` on its own without `trigger` or `duration_ms`.

**Counting installs.** The shell makes the random `instance_id` before the engine exists, uses it as the distinct id of its own events, and hands it to the engine, which adopts it when it has none stored. The browser's events use a different distinct id, so join on the `instance_id` property and count distinct values. An install is a distinct `instance_id` in `desktop_launched`; it's activated when the same `instance_id` has a successful `tool_used`. An engine that already held an id keeps its own (data carried over from another install), and Remove SnapOtter Data starts a new one.

### Desktop crash reports

The shell sends its own reports to Sentry (`apps/desktop/src-tauri/src/reporting/`), because the engine that normally does so may be the thing that failed. Only release builds have an address.

| Kind | When |
| --- | --- |
| `panic` | Rust code in the shell panics |
| `native_crash` | The shell dies on a signal (Linux, macOS) or an unhandled exception (Windows). Sent by the next launch |
| `startup` | The shell can't start at all |
| `setup_failure`, `engine_failure` | Setup stops, or the engine doesn't start or dies. A lost network, a full disk and a cancelled download are only counted in PostHog |
| `webview_crash` | The process that draws the window dies (Linux, Windows, macOS) |
| `page_error` | An uncaught error on the shell's own setup and problem pages: a fixed error name, line and column |
| `hang` | The window doesn't answer for about a minute (Linux, Windows) |
| `update_failure` | An update fails to install |

A report holds the kind, fixed codes, the numbers in an error (exit code, signal, OS error), function addresses with the build ids needed to resolve them, the versions and host facts listed above, `instance_id`, and up to 64 recent steps written as fixed words. When the engine's log ends in a known phrase, such as an out-of-memory message, the report names it with a fixed `log_marker`; the log text itself is never sent. A panic message is sent only where it is a literal from our source; anything formatted at run time is reduced to known phrases or withheld. There are no memory dumps, paths, host names or user names, and Sentry is told not to infer an IP.

Reports wait on disk while the computer is offline and go out at a later launch: at most 20, for at most 14 days, 10 a launch, and the same failure once a day. Not reported: a crash that Windows ends without running handlers (stack buffer checks, heap corruption), a forced kill, and a power cut. Those show only as `previous_exit` on the next launch.

### The choice while the engine is down

Settings > System > Privacy is the only control in the app. The shell reads it from the engine when the engine is ready, then at most every 10 seconds while there is something to send, and keeps a copy (`analytics-choice.json`) for when the engine is down. Off deletes everything waiting and records nothing new. If a saved choice exists but can't be read, or `shell.json` was damaged, the shell sends and keeps nothing until the engine answers. If the engine dies in the seconds between an opt-out and the shell's next read, the shell can still act on the old choice until the engine is back.

That setting needs a finished setup. Before then, `SNAPOTTER_TELEMETRY=off` in the environment the app starts with is the way to send nothing: it covers the shell and is passed on to the engine.

### Feedback events

Both ride `POST /api/v1/feedback` and go through `cleanFeedbackProperties()`, a cleaner separate from the allowlist above. Enum values live in `feedback.ts`.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `feedback_submitted` | A user submits genuine feedback (nav button, tool result, failed job, search miss, admin installer card) | `feedback_version`, `source`, `contact_ok`, `survey_id`, `prompt_variant`, `sentiment`, `feedback_type`, `message`, `contact_email`, `contact_name`, `company`, `tool_id`, `search_query`, `job_status`, `install_method`, `usage_type`, `important_areas`, `friction_area`, `prior_tool`, `selfhost_motivation`, `discovery_source`, `error_category` (contact details only with consent; `search_query` is the user-typed missing-tool query, the only free-text query ever sent) |
| `onboarding_survey_submitted` | A user completes the onboarding usage survey (`source: onboarding`) | `feedback_version`, `source`, `contact_ok`, `survey_id`, `prompt_variant`, `sentiment`, `feedback_type`, `message`, `contact_email`, `contact_name`, `company`, `tool_id`, `search_query`, `job_status`, `install_method`, `usage_type`, `important_areas`, `friction_area`, `prior_tool`, `selfhost_motivation`, `discovery_source`, `error_category` (the survey normally fills the onboarding fields: `usage_type`, `prior_tool`, `selfhost_motivation`, `discovery_source`) |

The onboarding survey is a profiling questionnaire, not feedback, so it gets its own event. Splitting the two keeps onboarding responses from swamping feedback metrics.

## Client events

Emitted from `apps/web` through `track()`; properties are filtered by the `ALLOWED` map in `analytics.ts`. Every client event also carries `app_version`, `instance_id`, and `deploy_mode` as stamped in `before_send` (and registered as super properties), so client usage splits by release and install type too. The SDK boundary drops every `$`-prefixed event except `$pageview`, `$pageleave`, and `$web_vitals`, keeping remote-config extensions and older SDK releases from adding autocapture, exceptions, surveys, conversations, opt-in, or identify events.

| Event | Fires when | Key properties |
| --- | --- | --- |
| `tool_opened` | A tool page opens | `tool_id`, `category`, `modality` |
| `file_added` | Files are added (cutover 2026-10-25, #1160: carries `tool_id` when added on a tool page, including `collage`) | `tool_id`, `file_count` |
| `tool_started` | Processing starts (cutover 2026-10-25, #1160: covers all 243 tools, including the 22 custom-lifecycle tools and `compare` that previously bypassed `useToolProcessor`) | `tool_id`, `is_batch`, `file_count` |
| `batch_processed` | A batch run finishes, including a run the client gave up on because the server never confirmed it | `tool_id`, `file_count`, `failed_count` (files with no result in a finished run, absent when none failed), `total_bytes` (sum of the input file sizes), `status` (`completed`, `failed`, or `canceled`; canceled means the server acknowledged a cancel request during the run, even if every file had already finished), `reason` (absent on completed runs; `canceled` on canceled runs; on failed runs the path that ended the run: the server's error `code` when the response carried one, e.g. `workspace-cap`, otherwise `http-<status>`, `socket`, `timeout`, `all-files-failed`, `server-failed`, `no-durable-result`, `download-<status>`, `download-failed`, `unzip-failed`, `settle-failed`, `bad-file-results`, `unconfirmed`, `start-failed`, `frame-handling-failed`) |
| `result_downloaded` | A result is downloaded | `tool_id` |
| `result_saved` | A result is saved to the library | `tool_id` |
| `search` | A tool search runs | `results_count`, `clicked_tool_id` |
| `tool_client_error` | The React error boundary catches a crash | `error_name`, `tool_id` (when on a tool route), `phase` (`render` or `chunk-load`) |
| `ai_bundle_prompted` | An AI install prompt is shown | `bundle_id`, `tool_id` (when shown on a tool page) |
| `ai_bundle_requested` | A user without settings:write opens a tool whose AI bundle is not installed | `bundle_id`, `tool_id` |
| `editor_opened` | The image editor opens | none |
| `editor_tool_used` | An editor tool is selected | `editor_tool` |
| `editor_exported` | An editor export attempt ends: the file reached the browser's download, or the export failed | `output_format`, `status` (`completed` or `failed`), `reason` (absent on completed exports; on failed ones `no-context` when the browser couldn't back or encode the canvas, `tainted` for a cross-origin image, `no-stage`, `server-convert` when the server refused or failed the conversion or couldn't be reached, `server-pending` when a queued conversion timed out or the dialog closed before it finished, `download`, or `bug`) |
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

posthog-js also captures `$pageview` and `$pageleave` on route changes, plus `$web_vitals`. It also attaches session-entry and initial-URL properties (`$session_entry_url`, `$session_entry_referrer`, `$initial_*`) to every event. These skip the `track()` allowlist, so the `before_send` hook is the boundary for them: it drops every other `$` event (`$conversations_loaded`, `$exception`, `$autocapture`, `$dead_click`, `$rageclick`, `$opt_in`, `$identify`, `$set`, and any future extension), strips query strings and fragments from every URL property, and deletes campaign parameters (`utm_*`, `gclid`, and the other ad-click ids) wherever posthog-js puts them, top-level or as `$session_entry_*` or `$initial_*` copies.

## Public site events

The landing and docs sites are our own surfaces and run the full PostHog web SDK through the `e.snapotter.com` proxy (see Invariants); the demo site reports only Cloudflare Web Analytics. Landing CTAs also send one named event besides autocapture:

| Event | Fires when | Key properties |
| --- | --- | --- |
| `landing_cta_clicked` | A landing element carrying `data-cta` is clicked or middle-clicked (`apps/landing/src/lib/cta-tracking.ts`) | `cta`, `location`, `detail` (the element's data attributes), `href`, `locale` |
