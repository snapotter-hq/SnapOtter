---
description: All SnapOtter environment variables with defaults. Configure auth, storage, AI models, analytics, and more.
---

# Configuration {#configuration}

All configuration is done through environment variables. Every variable has a sensible default, so SnapOtter works out of the box without setting any of them.

## Environment variables {#environment-variables}

### Server {#server}

| Variable | Default | Description |
|---|---|---|
| `PORT` | `1349` | Port the server listens on. |
| `HOST` | `0.0.0.0` | IP address the server listens on. On a bridge network (the default for `docker run` and Compose) keep `0.0.0.0` (or `::`), or published ports stop working. On a native install or a container on the host network, `127.0.0.1` keeps the API off the network; put a reverse proxy in front for remote access. [Embedded mode](#embedded-mode) works only with `0.0.0.0`, `::` or `127.0.0.1`, because its startup check calls `127.0.0.1`. With any other address, `::1` included, the container never counts as started, and a later crash stops it instead of restarting the server. Anything that isn't an IP address, `localhost` included, stops the server at startup. |
| `BASE_PATH` | (empty) | Public deployment path, e.g. `/snapotter`. Empty or `/` serves at the domain root. Applied at runtime; no image rebuild required. |
| `RATE_LIMIT_PER_MIN` | `1000` | Maximum requests per minute per IP. Set to 0 to disable rate limiting. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Maximum requests per minute per IP to the API key management endpoints (list, create, revoke). Keys in use for tool calls are not affected. Set to `0` for no limit. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Maximum batch requests per minute per IP to `/api/v1/tools/{section}/{toolId}/batch`. A batch carries many files, so it has its own ceiling. Set to `0` for no limit. |
| `CORS_ORIGIN` | (empty) | Comma-separated allowed origins for CORS, or empty for same-origin only. |
| `LOG_LEVEL` | `info` | Log verbosity. One of: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Which peers may set the client IP through `X-Forwarded-For`. The default believes only a private-network peer, so a reverse proxy on a Docker network or a LAN is trusted and a public client's forged header is not. Set `true` only when a proxy you control sits in front on a public address. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Set `off` to start a new instance with "Anonymous Product Analytics" switched off, so it sends nothing from its first boot. It only fills in the setting while nobody has chosen one. Once the setting is saved, by an admin or by this variable, changing the variable does nothing; an admin can still turn analytics on under Settings > System > Privacy. |

### Authentication {#authentication}

The booleans below accept only `true` and `false`, except `AUTH_ENABLED`, which also takes `optional` and `sso`. Anything else, `1` or `yes` or `on`, fails validation and the server exits before it starts listening.

| Variable | Default | Description |
|---|---|---|
| `AUTH_ENABLED` | `true` | Require a login. Set to `false` to run with no accounts at all. The visitor then runs as the configured anonymous role, which defaults to admin, so keep the default only on a trusted network. Set to `optional` to keep the app open without a login while a sign-in entry in the top nav still lets an admin sign in and back out. Pair it with a restricted `ANONYMOUS_ROLE`, such as user, so anonymous visitors cannot change instance settings. Set to `sso` to disable local password sign-in and send the login page straight to the configured OIDC or SAML provider; it requires `OIDC_ENABLED` or `SAML_ENABLED` to be true, and the time-limited break-glass variable below is the only way back in if the provider breaks. |
| `ANONYMOUS_ROLE` | `admin` | Role the synthetic anonymous user gets while authentication is off. The default `admin` keeps full access for every request, the historical behavior. A restricted role such as `user` can run tools but cannot change instance settings or manage users. A no-login instance is one shared user, so the shared file library, stored pipelines, schedules, API keys, job history, and job cancellation are withheld; visitors never see each other's data. Preferences stay one shared row. Anyone who needs stored pipelines, schedules, API keys, job history, or job cancellation should enable authentication. The role must exist and keep `tools:use` and `files:own`, or visitors cannot run anything. |
| `SSO_BREAK_GLASS_UNTIL` | (empty) | `AUTH_ENABLED=sso` recovery window. Set it to a future ISO 8601 timestamp with a timezone, such as `2026-12-31T18:00:00Z`, to let admin accounts sign in with a local password until that moment at `/login?local=1`. Non-admin accounts stay blocked. The window expires on its own, needs a restart to change, and logs a warning at boot and on every use, so it cannot become a silent permanent bypass. Leave it empty once the provider works. |
| `DEFAULT_USERNAME` | `admin` | Username for the initial admin account. Only used on first run. |
| `DEFAULT_PASSWORD` | `admin` | Password for the initial admin account. Change this after first login. |
| `MAX_USERS` | `0` (unlimited) | Maximum number of registered user accounts. Set to 0 for unlimited. |
| `SESSION_DURATION_HOURS` | `168` | Login session lifetime in hours (default is 7 days). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Set to `true` to skip the forced password-change prompt on first login. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Maximum login requests per minute per IP. Further attempts get a `429` until the minute is up. Repeated failures for one username usually hit `LOGIN_THROTTLE_MAX_FAILURES` first. An admin can override it under Settings > System. Set to `0` for no limit. A source build starts at 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Failed password logins one username may have inside `LOGIN_THROTTLE_WINDOW_S` before further attempts for it get a `429`, whatever IP they come from. They are let through again as the oldest failures age out of the window. Set to 0 to turn the throttle off. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Length of that window, in seconds. Must be at least 1; the server refuses to start on 0. |

### Storage {#storage}

| Variable | Default | Description |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` or `s3`. S3 and MinIO need a license with the s3_storage feature plus the `S3_*` variables below. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | PostgreSQL connection string, and the connection every request is served on. On 2.3.0 and later, set `DATABASE_MIGRATION_URL` too and this becomes the least-privilege runtime role, holding DML on the app's tables and nothing else. The Compose stack points it at its `postgres` service; leave it unset to start the in-container PostgreSQL. `REDIS_URL` decides Redis on its own, so one database can be external while the other runs here. To connect over a unix socket, name the socket directory in `host`, as in `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, and mount that directory into the container. |
| `DATABASE_MIGRATION_URL` | (empty) | Privileged connection, used only during boot to run migrations and grant the runtime role, then closed before the first request. Leave it empty and SnapOtter runs single-role, with `DATABASE_URL` doing both jobs. See [Least-privilege roles](/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string (used for BullMQ job queues). Compose points this at its `redis` service. For a unix socket, use `unix:///run/redis/redis.sock?db=5` (add `&password=...` if Redis needs one) and mount the socket into the container. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Directory for temporary files during processing. Cleaned up automatically. The image sets `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Directory for persistent user files (uploaded images, saved results). The image sets `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Cap in megabytes on what each user keeps in the Files library. A save that would pass it is refused with the amount used and the limit. A quota set on the user overrides it. Set to 0 for unlimited. |

### S3 object storage {#s3-object-storage}

Only read when `STORAGE_MODE=s3`. Miss any of the three required ones and startup fails with the name of the variable you left out.

| Variable | Default | Description |
|---|---|---|
| `S3_BUCKET` | (empty) | Bucket that holds uploads and outputs. Required. |
| `S3_ACCESS_KEY_ID` | (empty) | Access key. Required. In the container you can mount it instead, via `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (empty) | Secret key. Required. Same file convention: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Bucket region. |
| `S3_ENDPOINT` | (empty) | Custom endpoint for MinIO, R2, Backblaze, and other S3-compatible stores. Empty means AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Set to `true` for MinIO and anything else that wants `endpoint/bucket/key` instead of virtual-host addressing. |
| `S3_PREFIX` | (empty) | Key prefix, so one bucket can hold several instances. |

### Encryption at rest {#encryption-at-rest}

| Variable | Default | Description |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (empty) | 64 hex characters (32 bytes). Encrypts sensitive settings stored in the database. Anything that is not 64 hex characters is rejected at startup. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (empty) | The key you are rotating away from, same format. Set both during a rotation so existing rows still decrypt, then drop this one. |

### Embedded mode {#embedded-mode}

Run the image with neither `DATABASE_URL` nor `REDIS_URL` set and it starts its own PostgreSQL 17 and Redis inside the container, bound to loopback, with all data on the `/data` volume. Each service follows its own variable: set `DATABASE_URL` to a managed PostgreSQL and leave `REDIS_URL` unset to keep only Redis in the container, or the reverse. That is the shape a platform with SMB-mounted volumes needs, such as Azure Container Apps, where PostgreSQL cannot put its data directory but Redis has no such limit; the boot refuses an SMB/CIFS data directory with an error that names `DATABASE_URL`. This restores the single-command `docker run` experience for quick start, homelab, and upgrades from 1.x. It is a convenience path, not a production deployment: for production, run the 3-container Compose stack with separate PostgreSQL and Redis. Embedded mode requires running the container as root and is incompatible with arbitrary-UID runtimes (OpenShift, Kubernetes `runAsNonRoot`); use Compose there.

| Variable | Default | Description |
|---|---|---|
| `EMBEDDED` | `auto` | Starts the in-container database whose URL is unset, so leaving both unset runs both and setting one URL leaves the other service here. Set to `0` to disable both (the app then fails fast if no external `DATABASE_URL`/`REDIS_URL` is set, rather than silently starting an in-container database). |
| `REDIS_MAXMEMORY` | `512mb` | Memory cap for the embedded Redis (embedded mode only). Lower it on memory-constrained hosts such as a Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Loopback port for the embedded PostgreSQL (embedded mode only). Change it only when the container shares a network where 5432 is taken, such as `--network host`. It must differ from `EMBEDDED_REDIS_PORT` and be above 1023, because PostgreSQL runs as an unprivileged user that can't bind a privileged port on the host network. |
| `EMBEDDED_REDIS_PORT` | `6379` | Same, for the embedded Redis, which also runs as an unprivileged user. |
| `EMBEDDED_DB_PASSWORDS` | (empty) | Set to `1` to generate random passwords for the embedded PostgreSQL roles and Redis on the next boot, kept in `/data/.embedded-db-secrets`. TCP logins then need them. On a volume first created by 2.3.0 or later the PostgreSQL superuser can't log in over TCP at all; on an older volume the database owner is the superuser, and its password is what protects it. Use it whenever other programs share the container's network, such as with `--network host`. It stays on for that volume: the passwords are used on every boot even if you unset this, and deleting `/data/.embedded-db-secrets` only gets you new ones, or a boot that fails if the variable is unset. If the container won't start because one of those files is damaged, delete that file with `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` and start the container again; the next boot makes a new one. The variable takes `1`, `0` or empty, and any other value stops the boot. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Seconds the boot waits for the embedded Redis to answer `PING` before giving up. On timeout the container stops and logs why, instead of hanging. Whole seconds from 1 to 999999; there is no unlimited value, because waiting forever is the failure this bound exists to prevent. Raise it only if a slow host trips it. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Same, for the embedded PostgreSQL. The clock starts after first-boot `initdb` finishes, so it covers server start and crash recovery rather than the initial database creation. |

Upgrading from 1.x: put your old `snapotter.db` at `/data/snapotter.db` in the volume and embedded mode imports it into the embedded PostgreSQL on first boot. The import runs once; later boots skip it.

Telemetry note: embedded mode inherits the image's analytics default like any other configuration. The published image ships with analytics on; build with `--build-arg SNAPOTTER_ANALYTICS=off`, set `SNAPOTTER_ANALYTICS_DEFAULT=off` before the first boot, or use the in-app admin opt-out, to disable it.

### Processing limits {#processing-limits}

| Variable | Default | Description |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (unlimited) | Maximum file size per upload in megabytes. Set to 0 for unlimited. The published image ships `0`; a source build starts at 100. |
| `MAX_BATCH_SIZE` | `0` (unlimited) | Maximum number of files in a single batch request. Set to 0 for unlimited. The published image ships `0`; a source build starts at 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Largest number of URLs one URL-import request (`/api/v1/fetch-urls`) may fetch. A request over it gets a `400` that names the limit. Set to 0 for no limit. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | Largest page `GET /api/v1/audit-log` accepts. A request over it gets a `400` that names the limit. Raise it for a bulk export, or set it to 0 for no limit. |
| `CONCURRENT_JOBS` | `0` (auto) | Number of batch jobs that run in parallel. Set to 0 to auto-detect based on available CPU cores. |
| `MAX_MEGAPIXELS` | `0` (no app limit) | Maximum image resolution allowed in megapixels. Set to 0 to remove SnapOtter's own limit. The image decoder still refuses anything above about 268 MP (16383 x 16383 pixels), so a value above 268 has no extra effect. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Largest image, in pixels, that image OCR accepts. A larger upload gets a `400` before the job is queued, and the error names the limit and the image's dimensions. Set to 0 to remove the OCR-specific cap; the image decoder still refuses anything above about 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Largest image or mask, in pixels, that Object Eraser accepts for inpainting. A larger upload gets a `400` with `IMAGE_TOO_LARGE` before the job is queued, and the worker refuses an over-limit queued job. Set to 0 to remove the inpainting-specific cap; the image decoder still refuses anything above about 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Most pages one PDF OCR request may select. A larger selection gets a `400` that names the limit. Set to 0 for no page limit; the aggregate output byte cap and the job deadline still apply. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Most pages the PDF editor opens or saves. A larger document gets a `413`. Set to 0 for no page limit. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Most edit objects (text boxes, annotations, redactions and so on) one PDF editor save may carry. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Largest file, in MB, you can add to a PDF editor session: an image, a PDF to insert, or an attachment. Certificates for signing are always capped at 100 KB. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Largest edit document, in MB, one PDF editor save may send. A larger one gets a `413`. At least 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Most PDF editor sessions one user can hold open at once. Opening another gets a `429` until one is closed or expires. With auth off, the cap applies to everyone together. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Most files (images, PDFs, attachments, certificates) one PDF editor session can hold. Set to 0 for no limit. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | How long an idle PDF editor session keeps its uploaded copy and added files. Each action in the editor extends it. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Colon-separated directories the PDF editor searches for its Noto fonts. A font that isn't installed falls back to the closest standard font and the editor warns about it. |
| `MAX_CPU_UPSCALE_MP` | `4` | Largest input, in megapixels, that AI upscaling takes on a host without a GPU. The upscaled output is also capped at 16 times this value (64 MP by default), so a high scale factor lowers the input limit further. A bigger image is reduced to fit before upscaling; if that would leave the result no bigger than the original, the request is refused instead. Lanczos skips the input limit but not the output cap. Set to 0 for no limit, which needs a lot of RAM: RealESRGAN always builds a 4x buffer internally. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (unlimited) | Cap in GB on the combined size of uploads and stored results in the workspace. Once it's passed, uploads and tool requests get a 503 until files expire after `FILE_MAX_AGE_HOURS`. Set to 0 for unlimited; local storage still refuses writes with a 503 once the disk has less than 0.5 GB free. The published image ships `0`; a source build starts at 10. |
| `MAX_WORKER_THREADS` | `0` (auto) | Maximum worker threads for image processing. Set to 0 to auto-detect based on available CPU cores. |
| `PROCESSING_TIMEOUT_S` | `0` (no limit) | Timeout for each call into the Python sidecar that runs the AI tools, in seconds. Set to 0 for no limit. It does not cap image, PDF, or media jobs; `JOB_TIMEOUT_FAST_S` and `JOB_TIMEOUT_LONG_S` do that. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Seconds the Python AI sidecar and the accurate OCR runtime sit idle before they exit and free their memory (about 1.3 GB and 0.7 GB once warm). The Python process for document tools uses the same window. Each starts again on the next request, so the first call after an idle exit pays the library start-up cost, a few seconds. Set to 0 to keep them running. The default matches `AI_SESSION_IDLE_TIMEOUT`, so loaded models are not dropped earlier than that setting says. If you raise `AI_SESSION_IDLE_TIMEOUT`, raise this to match. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (auto) | Seconds a loaded AI model stays cached in the sidecar after its last use. Auto is 600. Read by the Python sidecar, which also drops every cached model when it exits after `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (auto) | Memory budget for cached AI models, in bytes. Auto is 40% of GPU memory, and no caching at all on a CPU-only host. Set it on a CPU host to cache models in RAM; set it to 1 to turn caching off on a GPU host. Read by the Python sidecar. |
| `MAX_AI_JOBS_PER_USER` | `5` | Single-file AI jobs one user may have queued or running at once. More get a `429` until one finishes. The AI pool runs one job at a time, so this keeps one user from holding it. Batch and pipeline AI runs don't count. Set to 0 for unlimited. |
| `JOB_TIMEOUT_FAST_S` | `120` | Deadline for one job on the fast pools (image and document tools), in seconds. A job that runs longer fails with a timeout error. Set to 0 for no limit. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Deadline for one job on the long pools (AI and media tools, plus any tool marked as long-running), in seconds. Set to 0 for no limit. Balanced and Best PDF OCR extend their own deadline by page count (2 and 5 minutes a page), up to 6 hours, so a large PDF doesn't need this raised. |
| `SYNC_WAIT_MS` | `8000` | How long a tool request waits for its job before the API stops waiting and returns `202` with a job id to follow over SSE, in milliseconds. It does not stop the job. Set to 0 to wait for the job however long it takes. |
| `MAX_PIPELINE_STEPS` | `20` | Maximum number of steps in a pipeline. Set to 0 for no limit. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Largest output a pipeline step may ask for, as width times height in pixels (the default is 8192 x 8192). A step whose settings ask for more is rejected before the pipeline runs. Set to 0 for no limit. |
| `MAX_CANVAS_PIXELS` | `0` (no limit) | Maximum canvas size in pixels for output images. Set to 0 for no limit. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Largest width times height, in pixels, the Resize tool may output (the default is 8192 x 8192). A larger output gets a `400` that names the limit. Set to 0 for no pixel limit; the per-side ceiling of 16383 still applies, so 0 tops out near 268 MP. A pipeline run also checks `MAX_PIPELINE_STEP_PIXELS`, so raise both when a step asks for more. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Largest width times height, in pixels, Content-Aware Resize accepts as input or output (25 MP by default). A larger input or target gets a `400` that names the configured limit. Seam carving is much more expensive than a plain resize, so this is lower than `MAX_RESIZE_OUTPUT_PIXELS`. Set to 0 for no pixel limit; the per-side ceiling of 16383 and the 2x enlargement ceiling still apply. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Seconds added to the Content-Aware Resize timeout for each source megapixel, with a 120 s floor. The timeout error names the image's megapixels, the resulting budget, and this setting. Set to 0 for no per-image timeout; the long-job deadline (`JOB_TIMEOUT_LONG_S`) still applies. |
| `MAX_SVG_SIZE_MB` | `50` | Largest SVG accepted before sanitizing, in megabytes. `0` behaves differently here than in the rows around it. It removes the pre-parse size cap entirely rather than raising it, so leave this one set. |
| `MAX_LOGO_SIZE_KB` | `2048` | Largest watermark image Watermark Image accepts, in kilobytes. A bigger file gets a `400` that names its size and the limit. Set to 0 for no limit. |
| `MAX_SPLIT_GRID` | `100` | Largest number of columns or rows Image Split accepts on either axis. A grid over it gets a `400` that names the limit. One request is still capped at 400 tiles whatever this is set to. Set to 0 for no axis limit. |
| `MAX_PDF_PAGES` | `0` (unlimited) | Maximum number of PDF pages for PDF-to-image conversion. Set to 0 for unlimited. |
| `MAX_VIDEO_DURATION_S` | `0` (unlimited) | Longest video the video tools accept, in seconds. Longer files are rejected before processing, with the duration and the limit in the error. Set to 0 for unlimited. |
| `MAX_AUDIO_DURATION_S` | `0` (unlimited) | Same, for the audio tools. |
| `STEM_MAX_DURATION_S` | `1200` | Longest track Stem Separation accepts, in seconds (20 minutes by default). Demucs holds the whole track in memory several times over, so memory use grows with length. A longer track gets a `400` that names the limit. Set to 0 for unlimited, and make sure the container has the memory for it. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (unlimited) | Highest overall bitrate the video tools accept, in kilobits per second. Set to 0 for unlimited. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Longest clip Reverse Video accepts, in seconds. The reverse filter buffers the whole clip before writing frames, so a long upload costs memory out of proportion to its size. A longer clip gets a `400` that names the clip length and the configured limit. Set to 0 for no reverse-specific limit; `MAX_VIDEO_DURATION_S` and the job deadline still apply. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Longest clip Upscale Video accepts, in seconds. Each frame runs through the AI upscaler, so cost grows with clip length. A longer clip gets a `400` that names its length and the limit. Set to 0 for no limit; `MAX_VIDEO_DURATION_S` and the job deadline still apply. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Most frames Upscale Video accepts in one clip, counted after decoding. The frames sit on disk as PNG files while the job runs. Set to 0 for no limit. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Largest output frame Upscale Video produces, as width times height (the default is about 4K). A scale that would exceed it gets a `400`. Set to 0 for no limit. |
| `PREVIEW_TIMEOUT_S` | `300` | Time limit for encoding one in-browser preview clip of a video or audio file, in seconds. Document previews use `LIBREOFFICE_TIMEOUT_S` instead. Set to 0 for no limit. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Time limit for one LibreOffice conversion (Word, Excel and PowerPoint to PDF, the document converters, and document previews), in seconds. Set to `0` for no limit. |
| `GS_TIMEOUT_S` | `120` | Time limit for one Ghostscript pass while converting PDFs in Grayscale PDF, PDF/A Convert and Compress PDF, in seconds. Set to `0` for no limit. The job deadline still applies too (`JOB_TIMEOUT_FAST_S` for Grayscale PDF and PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Most frames Remove GIF Background accepts in one animation. Longer animations get a `400` that names the frame count. Set to 0 for no frame limit; a separate pixel budget still applies. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (off) | Address-space cap, in megabytes, for each of these helper processes: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc and pdfcpu in the media and document engines, plus, for images, exiftool, the HEIF, JPEG XL and JPEG 2000 decoders and encoders, the RAW decoder and the ffmpeg fallback decoder. ImageMagick isn't capped, because it has memory limits of its own, and neither is the AI sidecar. A process that passes the cap is killed instead of pushing the whole container into the out-of-memory killer. It caps virtual memory, not resident memory, so set it well above what a process really uses. The JPEG XL encoder needs the most: a 24 MP image needed about 1.8 GB and failed at 1 GB, and more threads or CPUs don't change that much. While the cap is set, the HEIF encoder is held to two worker threads, which brings a 24 MP encode down to about 0.8 GB at the cost of a slower encode. Start at `2048` and lower it only after testing your largest files. Set to 0 to turn it off and rely on the container memory limit. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Largest `settings` field a tool request may carry, in kilobytes, counted in UTF-8 bytes. Requests over the limit get a `400`. Set to 0 for no limit. Real tool settings are far smaller than 64 KB, so raise this only if a client sends unusually large settings. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Largest subtitle file (`.srt`, `.vtt`, `.ass`) Burn Subtitles and Embed Subtitles accept, in megabytes. Larger files get a `400` that names the file size and the limit. Set to 0 for no limit. A feature-length subtitle file is usually well under 1 MB. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Largest input YAML to JSON, JSON to YAML and XML to CSV accept, in megabytes. Larger files get a `400` that names the configured limit. Set to 0 for no conversion-specific limit; the shared upload limit (`MAX_UPLOAD_SIZE_MB`) still applies. |
| `MAX_CHART_DATA_POINTS` | `100` | Most data points Chart Maker plots from one CSV or JSON input. A larger input gets a `400` that names the configured limit. Set to 0 for no limit; the SVG grows with the point count, so raise it only as far as your server can render. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Longest value Edit Metadata writes into a single tag (artist, description, keywords and so on), in characters. Longer values get a `400` that names the tag and the limit. Set to 0 for no limit. Raise it if you store long captions or descriptions. A tag value also has to fit inside `MAX_SETTINGS_PAYLOAD_KB` and the operating system's per-argument limit (128 KB on Linux). |

### AI tools {#ai-tools}

These are read by the Python sidecar. Set them in the container environment (or `.env` for the published Compose files) and restart.

| Variable | Default | Description |
|---|---|---|
| `SNAPOTTER_GPU` | (empty) | Set to `0`, `false` or `no` to keep every AI tool on the CPU even when a GPU is present. Any other value, or leaving it empty, lets SnapOtter use the GPU it detects. Use it when a small GPU runs out of memory partway through a job, or when a driver problem makes GPU runs fail. It's more likely to matter on native and LXC installs, which now use the GPU when the pip cuDNN wheel is present. CPU runs are slower, and `MAX_CPU_UPSCALE_MP` applies to upscaling. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Folder holding the Stable Diffusion 1.5 inpainting model (diffusers layout) that Erase Object uses in its high-quality mode. The `inpaint-hq` feature bundle puts it here, so change it only if you keep the model somewhere else. `MODELS_PATH` is set by SnapOtter to `ai/models` under the data directory. |
| `SD15_INPAINT_STEPS` | `28` | Denoising steps per erase. More steps can add detail and take proportionally longer. |
| `SD15_INPAINT_STRENGTH` | `0.95` | How far the model may repaint the masked area, from 0 to 1. Lower values keep more of the original pixels (the area is first filled in from its surroundings, then lightly refined). Higher values let the model repaint more freely, and `1` ignores the surroundings and paints from noise, which is more likely to invent a new object. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | How strongly the model follows the prompts. Higher values follow them more literally; very high values can look harsh. |
| `SD15_INPAINT_PROMPT` | (empty) | Text describing what to paint into the erased area. Empty works best for removal, because the model then continues the surroundings. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Text describing what to keep out of the erased area. The default steers away from painting a new object in the gap. |
| `SD15_INPAINT_SEED` | `0` | Random seed. A fixed seed makes the same image and mask erase the same way every time. Change it to get a different result. |
| `AI_PRELOAD_BUNDLES` | (empty) | Install these AI feature bundles at boot, without an admin login. Set `all`, or a comma-separated list of ids from the [bundle table](/api/ai#feature-bundles). An unknown id stops the boot, and a bundle that is already installed is a no-op on the next boot. For a one-off install on a running server, run `snapotter-features preload --bundles all` inside the container. |

### Remote AI worker {#remote-ai-worker}

A small server, such as a NAS or a mini PC, can hand AI inference to a separate machine with a GPU. That machine runs the SnapOtter image as an AI worker: it serves the AI tools over HTTP and keeps loaded models in memory between requests. It runs no web interface, Postgres, or Redis. Files leave your SnapOtter server only for the duration of a job and are deleted on the worker before the result is sent back. Document tools always run on the SnapOtter server itself. Accurate OCR runs on the worker too when the worker has its own accurate OCR runtime installed for the same SnapOtter version.

Set these on the SnapOtter server that sends jobs to the worker:

| Variable | Default | Description |
|---|---|---|
| `AI_REMOTE_URL` | (empty) | Address of the AI worker, for example `http://gpu-box.lan:13590`. Empty runs every AI tool on this server. Only http and https URLs without credentials, a query string, or a fragment are accepted. AI tools whose bundles are installed on the worker show as installed here, so the bundles don't need to be on this server too. |
| `AI_REMOTE_TOKEN` | (empty) | Shared secret sent to the worker with every request. Required when `AI_REMOTE_URL` points at anything other than the loopback address. Use the same value as the worker, for example from `openssl rand -hex 32`. Also accepted as `AI_REMOTE_TOKEN_FILE` for Docker and Kubernetes secrets. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | How long to wait, in milliseconds, for the worker to accept a connection before giving up on it for that job. The default leaves time for a worker that wakes from sleep through Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | What happens when the worker doesn't answer in time. `local` runs the job on this server if its bundle is installed here. `none` fails the job with a 503 error. With either setting, a job whose bundle is installed only on the worker fails while the worker is unreachable. |

Set these on the worker:

| Variable | Default | Description |
|---|---|---|
| `SNAPOTTER_ROLE` | (empty) | Set to `ai-worker` to start the container as an AI worker instead of the SnapOtter app. The worker skips the database setup, still applies `PUID` and `PGID` and prepares the AI environment, and then starts the worker server. Any other value stops the container with an error. |
| `AI_REMOTE_TOKEN` | (empty) | The same shared secret as on the SnapOtter server. The worker refuses to start without it, because it listens on all network interfaces. |
| `AI_REMOTE_PORT` | `13590` | Port the worker listens on. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Address the worker listens on inside the container. Set `127.0.0.1` to accept only connections from the same machine, which also lifts the token requirement. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Largest request the worker accepts, in bytes, input files included. Larger requests get a 413 error. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Accurate OCR requests allowed to wait behind the one running on the worker. Past this the worker answers `503` before staging the upload, and the server falls back to its own runtime when `AI_REMOTE_FALLBACK` allows. Set to 0 for no queue limit. |
| `AI_PRELOAD_BUNDLES` | (empty) | Installs these AI feature bundles on the worker before it accepts requests, without a database or an admin login. Set `all`, or a comma-separated list of ids from the [bundle table](/api/ai#feature-bundles). Bundles that are already installed are skipped. The worker skips `ocr`, because the accurate OCR runtime has its own installer, which this setting does not run. |

To start a worker on an NVIDIA GPU machine, download `docker/docker-compose-ai-worker.yml` from the release you run, put `AI_REMOTE_TOKEN` and `AI_PRELOAD_BUNDLES` in a `.env` file next to it, and start it with `docker compose -f docker-compose-ai-worker.yml up -d`. Then set `AI_REMOTE_URL` and the same `AI_REMOTE_TOKEN` on your SnapOtter server and restart it. The worker answers `GET /livez` without a token, which is what its health check uses.

**Accurate OCR on a worker.** The worker's `AI_PRELOAD_BUNDLES` skips `ocr`, because the accurate pack has its own signed installer. Install it once with the SnapOtter image at the same release as the worker, against the worker's data volume, while the worker is stopped:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

The one-off container runs the normal app with its embedded databases while the installer works, and the pack stays in the shared data volume. Start the worker again after the install finishes; `/v1/capabilities` then reports `ocrRuntime.available: true`. The runtime is tied to the SnapOtter version, so repeat this after upgrading the worker.

The worker speaks plain HTTP. Keep it on a trusted network or a VPN, or put a reverse proxy with TLS in front of it, and never publish its port to the internet.

**Wake-on-LAN.** A worker that sleeps between jobs can be woken by the first request. Enable Wake-on-LAN in the worker's firmware and operating system, and have your router or a small helper send the magic packet when traffic for the worker's address arrives. SnapOtter waits up to `AI_REMOTE_CONNECT_TIMEOUT_MS` for the worker to answer. Raise it if your machine takes longer to wake, and keep `AI_REMOTE_FALLBACK` at `local` if jobs should still run while the worker is asleep or off.

### Engines {#engines}

SnapOtter looks up each processing binary on `$PATH` inside the container, so these stay empty unless you mount a build of your own.

| Variable | Default | Description |
|---|---|---|
| `FFMPEG_PATH` | (empty) | Path to the `ffmpeg` binary behind the video and audio tools. |
| `FFPROBE_PATH` | (empty) | Path to `ffprobe`, which reads media files before they're processed. Point it at the same build as `FFMPEG_PATH`. |
| `QPDF_PATH` | (empty) | Path to `qpdf`, used by the PDF tools and to check uploaded PDFs. |
| `SOFFICE_PATH` | (empty) | Path to LibreOffice's `soffice`, used for office document conversions. |
| `PDFCPU_PATH` | (empty) | Path to `pdfcpu`, used by some PDF tools. |
| `GS_PATH` | (empty) | Path to Ghostscript's `gs`, used by the PDF tools and PDF OCR. |
| `PANDOC_PATH` | (empty) | Path to `pandoc`, used by document conversions. |
| `TESSERACT_PATH` | (empty) | Path to `tesseract`, used by the OCR tools and PDF OCR. |
| `CAIRE_PATH` | (empty) | Path to `caire`, used by content-aware resize. |
| `SNAPOTTER_FONT_FILE` | (empty) | Font file for text drawn onto video (burn subtitles, video watermark). Empty uses the first font the image finds. |
| `SNAPOTTER_FONT_FAMILY` | (empty) | Family name of `SNAPOTTER_FONT_FILE`. Empty means `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (empty) | Hardware video encoder family, `nvenc` or `vaapi`. Empty encodes in software. |

`SNAPOTTER_HW_ACCEL` needs an ffmpeg built with that encoder family, and the ffmpeg in the image has neither. With the image's own binary the setting falls back to software encoding and says so in the startup log. To use it, mount your own ffmpeg build, point `FFMPEG_PATH` and `FFPROBE_PATH` at it, and give the container the GPU device. For `nvenc`, also set `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`: the image asks for `compute,utility` only, and without `video` the NVIDIA runtime doesn't mount the encode library, so the encoder is listed but every encode fails. A path override that doesn't exist or isn't executable is also named in the startup log, and every job that needs that binary fails until you fix the path or unset it.

The published Compose files pass all of them through from `.env`, so setting them there is enough.

### Cleanup {#cleanup}

| Variable | Default | Description |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | How long unsaved processing results (raw uploads and tool outputs) are kept before automatic deletion. Files you explicitly save to the Files library are not affected and persist until you delete them. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | How often the cleanup job runs. |
| `JOBS_RETENTION_DAYS` | `30` | Days a finished job record (completed, failed or canceled) is kept before the retention sweep, which runs every 6 hours, deletes it. An admin can override it under Settings > System. Users and teams on legal hold keep theirs. Set to 0 to keep them forever. |
| `AUDIT_RETENTION_DAYS` | `0` (forever) | Days audit log entries are kept. Same override and legal hold rules. Nothing is deleted while tamper-resistant audit logging is on. Set to 0 to keep them forever. |

### Enterprise license {#enterprise-license}

| Variable | Default | Description |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (empty) | License key that unlocks the enterprise features, such as SAML, SCIM and S3 storage. Read at startup, so restart after changing it. An invalid or expired key logs a warning and the server runs without them. In the container you can mount it instead, via `SNAPOTTER_LICENSE_KEY_FILE` (see [Docker secrets](/guide/security#docker-secrets)). |

### Appearance {#appearance}

| Variable | Default | Description |
|---|---|---|
| `DEFAULT_THEME` | `light` | Default theme for new sessions. `light`, `dark`, or `system`. |
| `DEFAULT_LOCALE` | `en` | Default interface language. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Default tool layout. `sidebar` or `fullscreen`. |
| `DISABLED_TOOLS` | (empty) | Comma-separated tool ids to hide at first boot, for example `resize,crop,convert`. Seeds the Settings > Tools value on first boot only, so an admin's later change wins; empty disables nothing. Unknown ids are ignored with a startup warning. Disabling a base tool also disables its conversion and compress presets. |
| `DISABLE_AI_TOOLS` | `false` | Set to `true` to hide every AI tool from the grid and search, refuse its API route, and skip it in pipelines and batch runs. Read at startup, so restart after changing it. Settings > AI Features stops offering installs while it is on; an admin cannot override it from Settings > Tools. |

### Docker permissions {#docker-permissions}

| Variable | Default | Description |
|---|---|---|
| `PUID` | `999` | Run the container process as this UID. Set to match your host user for bind mounts (`id -u`). Needs a writable root filesystem; see the [security guide](/guide/security#why-read-only-is-not-set). If the ID can't be applied, the container stops with an error rather than starting as 999. |
| `PGID` | `999` | Run the container process as this GID. Set to match your host group for bind mounts (`id -g`). Needs a writable root filesystem; see the [security guide](/guide/security#why-read-only-is-not-set). If the ID can't be applied, the container stops with an error rather than starting as 999. |

## Docker example {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## Volumes {#volumes}

The Docker Compose stack uses four volumes:

- `/data` (app) - AI models, Python venv, and user files. Mount this to keep uploaded files and installed AI bundles across restarts.
- `/tmp/workspace` (app) - Temporary storage for files being processed. This can be ephemeral, but mounting it avoids filling up the container's writable layer.
- `SnapOtter-pgdata` (postgres) - PostgreSQL data directory. This holds all relational data (users, settings, pipelines, jobs, audit log). Back up via `pg_dump` or volume snapshot.
- `SnapOtter-redisdata` (redis) - Redis append-only file for durable job queues.
