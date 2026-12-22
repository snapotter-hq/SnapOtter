---
title: Error codes
description: The error body shape, the stable codes, and what to do about each one.
---

# Error codes {#error-codes}

Every JSON error response has the same shape:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Field | Always present | Meaning |
|-------|----------------|---------|
| `error` | Yes | A human-readable message. Safe to show to users. Do not parse it. |
| `code` | Yes | A stable, machine-readable code. Branch on this. |
| `requestId` | Yes | The server's ID for this request. Quote it when you report a problem; it matches the server log. |
| `details` | Sometimes | More context for some 4xx errors, such as the validation message. |

Messages can change between releases. Codes do not, so write client logic against `code`.

## Codes from the HTTP status {#status-codes}

When a route does not set its own code, the server derives one from the status:

| HTTP status | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

Any other 4xx falls back to `BAD_REQUEST`, and any other 5xx to `INTERNAL_ERROR`.

A route can set a more specific code, and then the response carries that code instead. For example, a tool that cannot run because its AI bundle is missing returns a feature-specific code. Those codes are described with the feature that raises them.

## Authentication and access {#auth-codes}

| `code` | Status | What to do |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Send `Authorization: Bearer <token>` with a session token or an API key (`si_...`). |
| `FORBIDDEN` | 403 | The credential is valid but lacks the permission. Ask an admin for the permission. |
| `MUST_CHANGE_PASSWORD` | 403 | The account must change its password before it can call other endpoints. Call `POST /api/auth/change-password` with the session token, then retry. |
| `USER_DISABLED` | 403 | The account is disabled. An admin has to re-enable it. |
| `LOGIN_THROTTLED` | 429 | Too many failed sign-in attempts. Wait before trying again. |
| `VALIDATION_ERROR` | 400 | The request body or parameters failed validation. `details` names the problem. |

The first-run admin account is `admin` with the password `admin` unless `DEFAULT_USERNAME` or `DEFAULT_PASSWORD` changed it. Unless `SKIP_MUST_CHANGE_PASSWORD` is set, that account gets `MUST_CHANGE_PASSWORD` on every call until the password changes.

## Jobs {#job-codes}

A job that fails reports its reason on the job itself, not in the HTTP error. Read `error.code` and `error.message` from `GET /api/v1/jobs/{jobId}`. See [Progress Tracking](/api/rest#progress-tracking).

A failed job keeps its `error.code` and `error.httpStatus` when the worker authored the failure: a tool input error (400), a vanished input (`INPUT_MISSING`, 410), a processing timeout (`PROCESSING_TIMEOUT`, 422), a rejected stored name (`INVALID_STORED_NAME`, 400), or a server fault (5xx). A route that waits on the job answers with that status and code too. Other failures carry the message alone, and the route answers `422 Processing failed`.

::: info Upgrade note
Before this change, a worker that failed on a 4xx error kept only its message, so `INPUT_MISSING`, `PROCESSING_TIMEOUT`, and `INVALID_STORED_NAME` all came back as `422 Processing failed` with no `code`. Branch on `code` rather than the status: the authored status now comes through, and with it the code.
:::

| `code` | Meaning | What to do |
|--------|---------|------------|
| `CANCELED` | The job was canceled by a user. It is not an HTTP status. Progress events carry `phase: failed` with this code. | Treat it as a user cancel. Do not retry it automatically. |
| `INPUT_MISSING` | The input was removed before the job ran. | Upload the file again. |
| `ENGINE_UNAVAILABLE` | A required engine could not start on the server. | Retry after an administrator repairs the install. |
| `JOB_STALLED` | Not returned to clients; it labels the server's error report. The worker lost the job's lock more times than the queue allows, usually because the server restarted or ran short of memory or CPU. The job fails with a message saying it was interrupted. | Retry. If it keeps happening, give the server more memory or lower `CONCURRENT_JOBS`. |

## Authentication and MFA {#mfa-codes}

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | The MFA policy requires enrollment, and this instance cannot enroll the user (no enterprise license). Licensed instances return 200 with `requiresMfaEnrollment: true` and walk the user through enrollment instead. | Do not retry. An administrator has to change the policy or use the offline recovery CLI. |
| `MFA_POLICY_UNAVAILABLE` | 503 | The server could not read the MFA policy during sign-in. | Retry the sign-in shortly. |
| `INVALID_CODE` | 401 | The TOTP or recovery code is wrong. | Ask the user for a fresh code and retry. Repeated failures end in `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | Too many wrong codes. The challenge is discarded. | Start the sign-in again to get a new challenge. |
| `MFA_EXPIRED` | 401 | The MFA or enrollment challenge expired or does not match. | Start the sign-in again. |
| `MFA_NOT_CONFIGURED` | 401 | The account has no TOTP secret, so a code cannot be checked. | Enroll MFA before signing in with a code. |
| `MFA_ALREADY_ENABLED` | 409 | MFA is already active on the account. | Do not enroll again. |
| `NO_PHOTOS_FOUND` | 400 | No separate photos were detected on the page. | Lower the background threshold or the minimum photo size and try again. |
| `NO_PENDING_ENROLLMENT` | 400 | An enrollment confirmation arrived with no pending enrollment. | Call the enroll endpoint first. |
| `MFA_NOT_ENABLED` | 400 | The action needs MFA to be on, and it is off for this user. | Skip the action, or enable MFA first. |
| `MFA_DECRYPTION_FAILED` | 500 | The stored TOTP secret cannot be decrypted. | Operator action. This usually means the encryption key changed. Check `DATA_ENCRYPTION_KEY` and `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | A stored value (a setting, a webhook auth header, or a TOTP secret) cannot be decrypted. | Operator action, as above. Do not retry. |
| `IDLE_TIMEOUT` | 401 | The session expired after a period of inactivity. | Sign in again. |
| `INVALID_PASSWORD` | 401 | The current password is wrong on a password change. | Ask the user for the current password. |
| `PASSWORD_CHANGED` | 409 | The password changed in another session, or an administrator reset it, while this request was running. | Sign in again. |
| `OIDC_NO_PASSWORD` | 400 | A password change or reset was requested for an account created through SSO. | Direct the user to the identity provider. |

## OIDC {#oidc-codes}

OIDC failures during sign-in do not return a JSON body. The login route redirects to the login page with a generic reason, and the audit log records the code. The logout route still ends the local session when the identity provider cannot be reached.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | None (redirect) | The issuer URL is `http`, but `EXTERNAL_URL` is `https`, so the client refuses discovery. | Administrator: serve the issuer over `https`, or run the instance over `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | None (redirect) | Discovery of the issuer timed out. | Check that the server can reach the issuer, then retry. |
| `OIDC_DISCOVERY_FAILED` | None (redirect) | Discovery failed for another reason. | Check the issuer URL and the server's outbound access. |
| `OIDC_END_SESSION_INVALID` | None (logout continues) | The identity provider's `end_session_endpoint` is not a valid URL. The local session is still cleared. | Administrator: fix the provider's metadata. |
| `OIDC_END_SESSION_SCHEME` | None (logout continues) | The `end_session_endpoint` uses a scheme the server does not allow. The local session is still cleared. | Administrator: fix the provider's metadata. |

## SAML {#saml-codes}

SAML failures do not set a `code`. A failed assertion redirects to the login page with `saml_auth_failed`, and the `SAML_LOGIN_FAILED` audit event records the reason.

## SCIM {#scim-codes}

SCIM routes answer with the RFC 7644 error envelope (`schemas`, `detail`, `status`, and sometimes `scimType`). Most failures do not set `code`; a licence refusal adds `ENTERPRISE_REQUIRED`. Branch on the HTTP status, and on `code` when one is present.

## Teams, roles, and users {#team-role-codes}

Duplicate team or role names return the generic `CONFLICT`, and a missing team or role returns `NOT_FOUND`.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | The caller's role does not allow the change. The target sits above the caller's authority, the role is built in, or the request grants permissions the caller does not hold. | Do not retry. Ask a user with more authority. |
| `UNKNOWN_ROLE` | 400 | The role ID does not match an existing role. | Fix the role ID. List the roles to find it. |
| `UNKNOWN_TEAM` | 400 | The team ID does not match an existing team. | Fix the team ID. |
| `SELF_DEMOTE` | 400 | An admin tried to remove their own admin role. | Have another admin make the change. |
| `SELF_DELETE` | 400 | An admin tried to delete their own account. | Have another admin delete it. |
| `LAST_ADMIN` | 400 on user routes, 409 on GDPR purge routes | The change would leave no admin, or purge a team that holds every admin. | Make another user an admin first. |
| `USER_LIMIT_REACHED` | 403 | The instance is at its `MAX_USERS` limit. | Remove a user, or raise `MAX_USERS`. |

## Scheduled pipelines {#schedule-codes}

The `/api/v1/schedules` routes use these codes. Folder paths are relative to the operator's `WATCH_FOLDERS_ROOT`.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | The server has no `WATCH_FOLDERS_ROOT`, so schedules can't be created, edited, or run. Listing and pausing still work. | Ask an administrator to set `WATCH_FOLDERS_ROOT` and restart. |
| `INVALID_CRON` | 400 | The cron expression isn't five valid fields, or it names a date that never occurs. | Use `minute hour day-of-month month day-of-week`, for example `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | The timezone isn't an IANA name. | Use a name such as `Europe/Berlin`, or `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | A folder is empty, absolute, hidden, contains `..`, or isn't a directory. | Send a plain relative path such as `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | The input and output folders are the same, or one sits inside the other. | Pick two separate folders. |
| `WATCH_FOLDER_ESCAPE` | 400 | A folder resolves outside `WATCH_FOLDERS_ROOT`. | Keep folders inside the root. |
| `WATCH_FOLDER_SYMLINK` | 400 | A folder, or `.processed`, is a symlink. | Use a real directory. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | A folder doesn't exist and couldn't be created. | Check the path and the permissions on the root. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` can't be created, doesn't exist, or isn't a directory. | Ask an administrator to fix the root's path and permissions. |
| `SCHEDULE_RUNNING` | 409 | A run of this schedule is already in progress. | Wait for it to finish, then run again. |
| `LIMIT_REACHED` | 400 | The user already has the maximum number of schedules. | Delete one you no longer use. |

## Features and AI bundles {#feature-codes}

Tools, batch runs, and pipelines that need an optional AI bundle use these codes.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409, or 400 from Smart Crop's face mode | The tool, or one step of a pipeline or batch, needs a bundle that is not installed. The body includes `feature` (the bundle ID) and `featureName`. | Install the bundle in Settings, then retry. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | An install or offline import was refused because the bundle's x86-64 libraries need AVX and this server's CPU doesn't have it. Nothing was downloaded or installed. The body includes `feature` (the bundle ID) and `reason` (`cpu-no-avx`). `GET /api/v1/features` reports the same bundle with `compatibility: "incompatible"` and `compatibilityReason: "cpu-no-avx"`. | Run SnapOtter on a CPU with AVX, or on arm64. Other bundles still install. |
| `FEATURE_INSTALL_BUSY` | 409 | A cancel was refused because the installer is writing the shared AI environment, and stopping it there would break every installed AI tool. | Wait for the install to finish, then uninstall the bundle if you don't want it. |
| `install-lock-perms` | 503 | The AI install lock file on the data volume is owned by another user and is world-accessible, so the installer will not take the lock. | An administrator fixes the data volume ownership so `PUID` and `PGID` match the app user, or deletes `<data>/ai/install.flock`, then retries. |
| `FEATURE_INCOMPATIBLE` | 501, or 400 when Fast OCR gets a language it can't read | The installed feature cannot do the requested quality or language. | Change the setting, or install a bundle that supports it. |
| `ENGINE_UNAVAILABLE` | 503 | A required engine could not start, or an OCR runtime was removed after the request was validated. | Retry after an administrator repairs or reinstalls the feature. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium is not installed, so HTML to image cannot run. | Ask an administrator to install the browser. |
| `BROWSER_CRASHED` | 503 | The screenshot browser crashed while rendering. | Retry the request. |

## Tools {#tool-codes}

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | The uploaded input was removed before the job ran. | Upload the file again and submit the job. |
| `ANALYSIS_EXPIRED` | 410 | The passport photo analysis expired before generation. | Analyze the photo again, then generate. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | The background removal result expired before the follow-up step. | Remove the background again. |
| `NOT_ANIMATED` | 400 | Remove GIF Background received a still image. | Use Remove Background for still images. |
| `TOO_MANY_FRAMES` | 400 | The animation has more frames than the server allows (`GIF_BG_MAX_FRAMES`). | Send a shorter animation, or ask an administrator to raise the limit. |
| `TOO_MANY_PIXELS` | 400 | The animation's canvas times its frame count is over the server's limit: 268,402,689 pixels (16383 x 16383) for Remove GIF Background, or the GIF workload cap for other animated tools. | Send fewer frames or a smaller animation. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | An AI image tool got a multi-page TIFF or an animated GIF or WebP, and the output format would keep every frame. These tools run their model on one image at a time. | Split the file into separate images. Where the tool has an output format setting, a still format such as PNG processes the first frame only. |
| `IMAGE_TOO_LARGE` | 400 | The image has more pixels than the decoder accepts. | Send a smaller image. |
| `SVG_TOO_COMPLEX` | 400 | The SVG didn't finish rasterizing within `JOB_TIMEOUT_FAST_S`. Filters on shapes that `<use>` repeats are the usual cause, since each copy repaints the filter. | Simplify the filters or repeated shapes, or ask an administrator to raise the limit. |
| `RESULT_TOO_LARGE` | 400 | The settings would produce an image larger than the encoder or pixel limit allows. | Use a smaller image or settings that make a smaller result. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Set Image DPI got a WebP, GIF, AVIF or JXL file, and those containers cannot store a print resolution. | Convert the image to PNG, JPEG or TIFF first, then set the DPI. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize ran past the engine's time limit for this image. | Try a smaller image or a larger target size. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice or pandoc couldn't open the document. It may be damaged, password-protected, or not the format its extension says. | Check the file opens in an office app, then send it again. |
| `PDF_DAMAGED` | 400 | The PDF engine found broken document structure. | Run the file through Repair PDF, then retry. |
| `PDF_PASSWORD_PROTECTED` | 400 | The PDF is encrypted and this tool can't open it. | Unlock it with Unlock PDF first. |
| `PASSWORD_REQUIRED` | 400 | The Office file is encrypted and no password was supplied. | Enter the password used to open the file, then retry. |
| `NOT_OFFICE_PACKAGE` | 400 | The file is not a valid .xlsx, .docx, or .pptx package, or its entries are malformed. | Check the file opens in an Office app, keep its original extension, and upload it again. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | The Office package expands past the 512 MB uncompressed limit. | Send a smaller file, or remove embedded media and try again. |
| `ENCRYPTION_UNSUPPORTED` | 400 | This Office file's encryption scheme is not supported. | Re-save it as a modern .xlsx, .docx, or .pptx in an Office app, then retry. |
| `NO_AUDIO_TRACK` | 400 | The file has no audio stream for an audio tool to use. | Send a file that has audio. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg couldn't read the audio or video: it found no packets, no codec parameters, no `moov` atom, or data it can't parse. | Check the file plays in a media player, or re-export it, then retry. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Upscale Video needs a GPU and this server has none available to the AI sidecar. | Run SnapOtter on a host with an NVIDIA GPU, or use the Upscale tool on single frames. |
| `UPSCALE_VIDEO_LIMIT` | 400 | The clip is over `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` or `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. The message names which one. | Trim the clip, pick 2x, or ask an administrator to raise the limit. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Upscale Video couldn't read the video's frame rate or decode any frames. | Re-export the clip and try again. |
| `SOURCE_FPS_UNKNOWN` | 400 | The source frame rate couldn't be read, so a multiplier couldn't be resolved. | Choose a target frame rate instead of a multiplier, or re-export the clip with a readable frame rate. |
| `AUDIO_DURATION_UNKNOWN` | 400 | The audio's length couldn't be read, so a target file size can't be planned. | Use bitrate mode instead, or re-export the file and retry. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | Target size was requested for an output format whose file size doesn't follow its bitrate: Vorbis is VBR here, and FLAC and WAV are lossless. | Choose MP3 or M4A output, or switch to bitrate mode. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | The target is smaller than the audio can reach at the lowest supported bitrate. | Choose a larger target, or trim the clip first. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode got input that isn't Base64. Whitespace is ignored and both the standard and URL-safe alphabets are accepted. | Check the text for stray characters or a cut-off end. |
| `DECODED_DATA_NOT_TEXT` | 400 | The Base64 is valid but decodes to binary data, not UTF-8 text. | Decode it with a tool that saves a file instead of showing text. |
| `PAGE_OUT_OF_RANGE` | 400 | The page range names a page the PDF doesn't have. | Check the page count and send a range inside it. |
| `INVALID_PAGE_RANGE` | 400 | The page range isn't valid syntax. | Use page numbers like `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | Remove Pages was asked to remove every page. | Keep at least one page. |
| `NESTING_TOO_DEEP` | 400 | The JSON or XML is nested more than 100 levels deep. | Flatten the document, then convert it. |
| `IMAGE_UNDECODABLE` | 400 | The image can't be decoded, or its dimensions can't be read. The file may be damaged or use an encoding the decoder doesn't support. | Re-export the image from another app, or convert it to PNG or JPEG first. |
| `INVALID_SETTINGS` | 400 | A setting is out of range or doesn't fit this file: a crop outside the image, a resize of zero, a GIF frame the animation doesn't have, a passport spec that doesn't exist. The `error` text names the setting. | Fix the setting named in `error`, then retry. |
| `CHART_DATA_INVALID` | 400 | Chart Maker couldn't read chart data from the file: the CSV or JSON doesn't parse, has no numeric column, has more rows than the server's data point cap, or has a negative value. The `error` text says which. | Send CSV or JSON with rows under the cap, each a label and a number of zero or more. |
| `NO_FACE_DETECTED` | 400 | Passport Photo found no face in the image. | Send a clear, front-facing photo with good lighting. |
| `TARGET_SIZE_UNREACHABLE` | 400 | Compression, or a passport photo's size limit, can't get the file under the requested size, even after scaling it down. | Ask for a larger target size, or crop the image first. |
| `TARGET_SIZE_EXCEEDED` | 400 | Target-size compression returned a file larger than the requested target. | Ask for a larger target size, or crop the image first. |
| `TOO_MANY_PAGES` | 400 | OCR was asked for more pages than it processes in one job. | Select fewer pages with the page range. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | OCR on a multi-page TIFF read more than 1,000,000 bytes of text across its pages, which is more than one result can store. | Split the TIFF into smaller files and run OCR on each. |
| `OCR_QUEUE_FAILED` | 503 | The server could not add the OCR job to its queue, usually because Redis or the queue service is unreachable. | Retry shortly. If it keeps happening, check that Redis is running and reachable. |
| `METADATA_DAMAGED` | 400 | Edit Metadata found the image's existing EXIF data damaged, so it can't rewrite it safely. | Strip the metadata with Remove Image Metadata first, then edit. |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML or Markdown to PDF found a reference to an image, stylesheet, or font on the network, which the server doesn't fetch. | Embed the resource in the file (for example as a `data:` URI), then retry. |

## PDF editor {#pdf-editor-codes}

These come from the edit-pdf routes under `/api/v1/tools/pdf/edit-pdf`.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `SESSION_NOT_FOUND` | 404 | The editing session doesn't exist, has expired, or belongs to another user. | Open the PDF again to start a new session. |
| `SESSION_LIMIT` | 429 | You already have the maximum number of open editor sessions. | Close a session with `DELETE /session/:id`, then retry. |
| `NO_SOURCE` | 400 | A save without a session carried no PDF file. | Send the PDF as the `file` part, or pass a `sessionId`. |
| `INVALID_RANGE` | 400 | The `from` and `to` page range on an inspect request isn't valid. The `details` field says why. | Send a range inside the document, at most 20 pages at a time. |
| `INVALID_OPS` | 400 | The edit document is missing or doesn't match the schema. The `details` field names the problem. | Send an edit document that follows the schema. |
| `OPS_TOO_LARGE` | 413 | The edit document is over the size limit (`PDF_EDITOR_MAX_OPS_MB`). | Send fewer edits, or ask an administrator to raise the limit. |
| `OPS_MISSING` | 400 | The stored edit document for this save was removed before the job ran. | Make the edits again and save. |
| `TOO_MANY_OBJECTS` | 400 | The edit holds more objects than the server allows. | Split the work across several saves, or ask an administrator to raise the limit. |
| `ASSET_KIND_REQUIRED` | 400 | An asset upload sent its file before the `kind` field. | Send `kind` before the file part. |
| `INVALID_ASSET_KIND` | 400 | `kind` isn't one of the accepted asset kinds. | Use a kind named in the `error` text. |
| `INVALID_ASSET` | 400 | The uploaded asset is empty, isn't a valid PNG or JPEG image, or a certificate that isn't a `.p12` or `.pfx` file. | Upload a valid file of the right type. |
| `ASSET_TOO_LARGE` | 413 | A certificate file is over 100 KB. | Upload a smaller `.p12` or `.pfx` file. |
| `TOO_MANY_ASSETS` | 413 | The session already holds the maximum number of uploaded files. | Start a new session, or remove assets you no longer need. |
| `ASSET_MISSING` | 400 | The edits use an uploaded file that isn't in this session, or one that was removed before the job ran. | Upload the file again, then save. |
| `ASSET_NOT_FOUND` | 404 | The inserted PDF you asked to inspect isn't in this session. | Upload it again with `POST /session/:id/assets`, then retry. |

## Files {#file-codes}

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Saving to Files or restoring a deleted file would exceed the user's storage quota. | Delete files, or ask an administrator for more space. |
| `INVALID_STORED_NAME` | 400 | The server rejected a stored file name. | Upload the file again. |

## Remote sources {#remote-source-codes}

The `/api/v1/remote-sources` routes browse a Nextcloud, WebDAV, or S3 store that an administrator set up, and pull a file from it. A file over `MAX_UPLOAD_SIZE_MB` returns `PAYLOAD_TOO_LARGE` with status 413. Browsing an S3 source on an instance without the `s3_storage` licence feature returns `ENTERPRISE_REQUIRED`.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | The path is not a plain relative path under the source, for example it contains `..`, a backslash, or a control character, or it names a file where a folder was expected. The pagination cursor can also be malformed. | Send a path taken from a browse response, without changing it. |
| `REMOTE_NOT_FOUND` | 404 | The source is not configured on this instance, or the folder or file does not exist on it. | List the sources again, then browse to the file again. |
| `REMOTE_UPSTREAM_ERROR` | 502 | The remote store refused the request, rejected the configured credentials, redirected outside the configured folder, or sent a listing the server cannot read. | Retry. If it keeps failing, an administrator checks the source URL and credentials in the server environment. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | The remote store did not answer in time. | Retry after a short wait. |

## Storage {#storage-codes}

A tool or upload route answers 503 when the server cannot store the upload or the result. The `code` names the storage condition. A 503 can also carry `ENGINE_UNAVAILABLE`, listed under [Features and AI bundles](#feature-codes).

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | Stored uploads and results have reached `MAX_WORKSPACE_SIZE_GB`. They count against the cap until they expire after `FILE_MAX_AGE_HOURS`, so finishing a job does not return the space. | Delete stored files, or ask an administrator to raise `MAX_WORKSPACE_SIZE_GB`. Setting it to `0` removes the cap. |
| `disk-free-floor` | 503 | The server's disk has less free space than its floor, so it refuses new writes before trying them. | Free space on the server's storage volume, then retry. |
| `storage-full` | 503 | The local write failed because the storage reported it is out of space: `ENOSPC` or `EDQUOT`. | Free space on the server's storage volume, then retry. |
| `storage-not-writable` | 503 | The local write failed because the storage is read-only or the server may not write there: `EROFS`, `EACCES`, or `EPERM`. | Ask an administrator to fix the volume's mount or permissions, then retry. |
| `storage-write-failed` | 503 | Another local write failed, such as a timeout or an error that is not one of the conditions above. | Retry. If it keeps failing, an administrator checks the storage volume. |
| `storage-unavailable` | 503 | The storage service cannot be reached. The local filesystem returned an I/O error, or the S3 endpoint did not answer. | Retry after a short wait. If it keeps failing, an administrator checks the S3 endpoint and credentials. |

## Pipelines and batch {#pipeline-codes}

Pipeline and batch requests return the feature codes above for each step that needs a bundle. A job ID that is already in use returns `CONFLICT` with status 409. Send a new job ID.

A batch that finishes but cannot find one of its processed files at packaging time fails the finalize job, and no ZIP is produced.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | A processed file went missing before the batch could be packaged, usually because it was deleted while the batch was still running. | Run the batch again. |

## Settings {#settings-codes}

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | The key is not a known setting. | Check the key name. |
| `READONLY_SETTING` | 400 | The setting cannot be changed through the API. | Change it through the environment or the admin UI. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | The new value conflicts with other settings. The body names the setting in `setting` and lists the problems in `validationErrors`. | Fix the listed settings, then retry. |
| `SETTING_DECRYPTION_FAILED` | 500 | A stored setting cannot be decrypted. | Operator action, as for `DECRYPTION_FAILED`. |

For `VALIDATION_ERROR` on a setting, `details` holds the schema issues.

## Enterprise {#enterprise-codes}

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | The setting or policy needs an enterprise license, such as SSO enforcement or the MFA policy. | Use a licensed instance, or leave the setting off. |
| `ENTERPRISE_REQUIRED` | 403 | The endpoint needs an enterprise licence feature this instance is not licensed for. The `error` message names the feature. | Turn on the feature on a licensed instance, or use an endpoint your licence covers. |
| `IP_NOT_ALLOWED` | 403 | The request's IP address is not in the allowlist. | Connect from an allowed network. |
| `INVALID_CIDR` | 400 | An allowlist entry is not a valid CIDR. The message lists the bad entries. | Fix the entries and save again. |
| `SELF_LOCKOUT` | 400 | Saving the allowlist would block the caller's current IP. | Add your current IP to the list first. |

GDPR purge routes return a plain `CONFLICT` with status 409 when a user or team is under legal hold.

## Desktop app {#desktop-codes}

Only the desktop app's runtime raises these. It serves its own window, so any other client gets one of them for everything but the health checks.

| `code` | Status | Meaning | What to do |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | The `Host` header isn't the window's own origin, `127.0.0.1` or `localhost` on the app's port. A DNS rebinding page gets this. | Use the app's window. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | The request has no session cookie for this launch. Each launch has a new token, so a cookie from an earlier one fails too. | Use the app's window, which signs in again on every launch. |
| `DESKTOP_TOKEN_INVALID` | 403 | The window's sign-in link carried a wrong or missing token. | Restart the app. |

## Codes that clients do not receive {#internal-codes}

These codes exist in the server source for logs, telemetry, or Fastify's own errors. A client does not get them in a response body or job row, so do not write client logic against them.

| `code` | Where it goes |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Reported to error tracking by the alert evaluator. An alert webhook's auth header cannot be decrypted. |
| `SIEM_DECRYPTION_FAILED` | Reported to error tracking by SIEM forwarding. The SIEM auth header cannot be decrypted. |
| `WEBHOOK_DECRYPTION_FAILED` | Reported to error tracking. The request that hit the same failure answers with `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Reported to error tracking when a staged upload cannot be removed. |
| `RETENTION_DEADLINE_BACKFILLED` | Reported to error tracking by the storage TTL sweep when it fills in a finished job's missing team retention deadline. The job's files then follow the team's retention. |
| `USERNAME_RACE_EXHAUSTED` | Raised when SSO auto-create loses the username race on every retry. The login page shows an error instead. |
| `ERR_OUT_OF_RANGE` | Thrown by the object storage reader for an invalid byte range. |
| `ETIMEDOUT` | Set on the timeout error for a GDPR export. The export fails, and it can be requested again. |
| `FST_REQ_FILE_TOO_LARGE` | Fastify's code for an upload over the limit. Clients get a 413 with `PAYLOAD_TOO_LARGE`, or the route's own 413 message. |
| `OCR_CACHE_PERMISSIONS` | Reported to error tracking as an operational fault when the AI data volume leaves the OCR runtime cache world-writable. The install job fails with a message that names the storage problem. |
| `OCR_RUNTIME_UNREACHABLE` | Reported to error tracking as an operational fault when the server never reached huggingface.co to download the OCR runtime. The install job fails with a message about network access, `HTTPS_PROXY`, `HF_ENDPOINT`, and offline import. |
