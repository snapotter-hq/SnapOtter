---
description: Command-line client for a self-hosted SnapOtter server. Install, configuration, commands, JSON mode and exit codes.
---

# SnapOtter CLI {#snapotter-cli}

Command-line client for a self-hosted SnapOtter server. It uploads a file to a
tool, follows the job (sync `200` or queued `202`), and saves the result, so
scripts and CI jobs do not have to assemble multipart requests with curl.

The CLI is a thin client over the public API. It does not bundle the image,
media, or document engines.

## Install {#install}

The package is not published to npm. Run it from a checkout, or link it after
building.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Requires Node 22.22 or newer.

## Configure {#configure}

Create an API key in SnapOtter under Settings > API Keys. A session token from
`POST /api/auth/login` also works.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

The file is written to `~/.config/snapotter/config.json` with `0600`
permissions. On Windows it follows `XDG_CONFIG_HOME` or `%USERPROFILE%\.config`.
Override the location with `--config` or `SNAPOTTER_CONFIG`.

Flags win over environment, and environment wins over the file:

| Setting | Flag | Environment |
|---|---|---|
| Server URL | `--url` | `SNAPOTTER_URL` |
| API key | `--api-key` | `SNAPOTTER_API_KEY` |

CI runs can skip the config file entirely:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Use {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

A tool id can also be the command, so `snapotter resize photo.jpg` is the same
as `snapotter run resize photo.jpg`.

Settings are a single JSON object, inline or as `@file`. `snapotter tools`
lists the ids this build knows. If the CLI is older than the server, pass a raw
path with `--path image/new-tool`.

Without `-o`, the result lands in the current directory under the filename the
server chose. An existing file is not overwritten unless `--force` is passed.

Progress goes to stderr. On success, stdout carries only the saved file's
absolute path, so `out=$(snapotter resize photo.jpg -s '{"width":100}')` works.

### Pipelines {#pipelines}

The API's pipeline endpoint takes the same upload, so `run` can drive it:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Queued jobs {#queued-jobs}

Long tools, and any tool whose sync window expires, answer `202`. The CLI polls
`GET /api/v1/jobs/:jobId` until the job settles. Use `--timeout` to bound that
wait (default 300 seconds) and `--request-timeout` for each HTTP request
(default 120 seconds).

When a wait times out, the job may still be running. The error carries the id:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON mode {#json-mode}

`--json` prints one object on stdout and suppresses progress. Errors also come
back as JSON, with the exit code inside.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Success shape:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Error shape:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Exit codes {#exit-codes}

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Unexpected error |
| 2 | Usage error (bad flag, missing file, unknown tool) |
| 3 | Configuration error (no URL or API key) |
| 4 | Authentication failed |
| 5 | Server or network error |
| 6 | The job failed or was canceled |
| 7 | Timed out following the job |

## Limits {#limits}

- One file per invocation unless the tool accepts more; pass every file after
  the tool id and the CLI sends them as separate `file` parts.
- Batch (`/batch`) and file-library operations are not covered yet.
- The whole file is read into memory before upload, so very large videos are
  better sent with `curl` for now.
