---
description: What anonymous usage data SnapOtter collects, when it is sent, how the desktop first-run choice works, and how to turn instance-wide product analytics off.
---

# What SnapOtter collects {#what-snapotter-collects}

Anonymous Product Analytics is on by default on every instance. A server install has no first-run prompt: an administrator can turn it off for the whole instance under Settings > System > Privacy, and that stops all analytics and crash-report traffic to PostHog and Sentry. The desktop app asks during first-run setup with a pre-checked **Share anonymous usage and crash reports** box. Leave it checked or clear it before you start setup; clearing it starts the runtime with `SNAPOTTER_ANALYTICS_DEFAULT=off`, so analytics begins off and nothing goes to PostHog or Sentry until you turn it back on in Settings.

When analytics is on, SnapOtter sends PostHog which tools and pipelines run, how long they take, whether they succeed, error codes, and file counts, along with the instance's anonymous id, its version, CPU architecture, operating system, install type, and whether it has a GPU. Crash reports go to Sentry with file names, paths, emails, and quoted values stripped out. It never sends your files, their names or paths, their contents, OCR output or extracted text, image metadata, or your account identity. PostHog and Sentry are the only destinations for analytics and crash reports, and with analytics off the server sends nothing to either. Requests outside analytics stay separate: the desktop update check described below, the runtime and updates you choose to download, optional AI models and bundles downloaded from Hugging Face, and the public SnapOtter websites covered in the events list.

## Events we send (when enabled) {#events-we-send-when-enabled}

- instance_started: once per boot, the app version, CPU architecture, operating system, deploy mode (`embedded`, `external`, `native`, or `desktop`), and whether a GPU is present. On desktop it also sends host facts reported by the app shell: host operating system (`host_os`), install format (`install_format`: `exe-nsis`, `dmg`, `appimage`, or `deb`), runtime backend (`runtime_backend`: `wsl2`, `vz-vfkit`, or `bwrap`), RAM in whole GB (`host_ram_gb`) and CPU count (`host_cpus`), and free disk space (`host_free_disk_gb`) as the lower edge of a bucket (0, 10, 25, 50, 100, 250, 500, 1000, or 2000 GB).
- auth_login and auth_login_failed: whether a password or OIDC login succeeded or failed, plus a fixed failure reason on password failures (never a username or email).
- tool_used: tool id, status, duration, category, whether it is an AI tool, an error code on failure, and the step name for a tool that reports one stage on its own (Passport Photo's analyze step).
- pipeline_executed: step count, tool ids, batch flag, file count, duration, status.
- ai_bundle_action: bundle id, action (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, or `imported`), duration, and on a failed install a failure category from a fixed list (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, or `other`). Installer output, paths, and error messages are never sent.
- feedback_submitted and onboarding_survey_submitted: submitted feedback and onboarding survey answers, with the source, survey id, and prompt variant. Contact name, email, and company are sent only when you tick the contact permission box.
- Frontend usage: which tool pages open (`tool_opened`), files added (`file_added`, counts only), tool started (`tool_started`), downloads (`result_downloaded`), saves (`result_saved`), search (`search`, result count only), batch processed (`batch_processed`), AI bundle prompts and requests (`ai_bundle_prompted`, `ai_bundle_requested`), React crashes caught by the error boundary (`tool_client_error`), editor opened, editor tool used, editor export status and failure reason (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline opened, step added, saved, and template picked (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), starter job clicks (`starter_job_clicked`) and tool suggestion clicks, home page file drops (`home_file_dropped`) and tool suggestions (`home_tool_suggestion_clicked`), automation prompt shown and accepted, and sponsor clicks.
- Feedback prompts: when a prompt is shown or dismissed (`feedback_prompt_shown`, `feedback_prompt_dismissed`), with its source, survey id, variant, and dismiss kind (`close`, `dont_ask_again`, or `snooze`).
- Degraded runs: `tool_run_degraded` when a run's sync response fails after the upload finished and the browser falls back to async streaming, with tool id, batch flag, trigger (`socket`, `timeout`, or `http-<status>` such as `http-502`), and whether progress had already been seen.
- Page views: `$pageview`, `$pageleave`, and `$web_vitals` on route changes. Query strings, fragments, campaign parameters, and ad-click ids are stripped before sending.
- Public SnapOtter websites: snapotter.com, docs.snapotter.com, and demo.snapotter.com are our own marketing and docs sites, separate from your instance. The landing and docs sites use PostHog for page views, clicks, masked session replays, heatmaps, dead clicks, and web vitals, with a first-party cookie and no consent banner; all three also use cookie-free Cloudflare Web Analytics. The landing page records `landing_cta_clicked` with which button was clicked, where it sits, its link, and the page language.
- Crash reports: error type, a redacted error message (file names, paths, emails, and quoted values removed), a source stack with file basenames, and for AI tools a Python traceback with file basenames only.

## What we never collect {#what-we-never-collect}

- File names or paths
- File contents
- OCR output text
- Image metadata (EXIF)
- Extracted document text
- Your account identity

PostHog sees the IP address each request comes from, as any server does. Browser analytics go through your instance's own `/ingest` proxy, so PostHog sees the instance's address, not the end user's; server events send a placeholder in its place. Our PostHog project discards the address it sees instead of storing it.

## Update notices {#update-notices}

While analytics is on, the server asks PostHog every few hours which SnapOtter release is newest, using the instance's anonymous id and its version. When a newer release exists, admins see a notice with a link to the release notes. Dismiss it and it stays hidden until the next release. Nothing is installed or downloaded for you, and with analytics off the server never asks.

The desktop app works differently. It never asks PostHog. Instead it checks `dl.snapotter.com` for a newer version a minute after it starts and then once a day, with a plain request that carries no identifier. That check has its own switch, **Check for Updates Automatically** in the SnapOtter menu, which is on by default and separate from the analytics switch. Turn it off and SnapOtter only checks when you pick **Check for Updates…**. Nothing downloads or installs until you say so.

## Turning it off {#turning-it-off}

Admins: Settings > System > Privacy, flip "Anonymous Product Analytics" off. It stops immediately, instance-wide, and nothing more is sent to PostHog or Sentry. On the desktop app, clearing the **Share anonymous usage and crash reports** box during first-run setup does the same before the runtime starts. To build an image that can never emit, set the `SNAPOTTER_ANALYTICS=off` build arg. `SNAPOTTER_TELEMETRY=off` in the server's environment does the same at runtime without a rebuild. Turning analytics off does not stop the desktop update check described above or downloads you start yourself, such as updates and optional AI models or bundles from Hugging Face.

To start a new instance with analytics already off, add `SNAPOTTER_ANALYTICS_DEFAULT=off` to the server's environment before its first boot. With Docker Compose, put it under the app service's `environment:`, because setting it in `.env` alone doesn't reach the container.
