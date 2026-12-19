# SnapOtter CLI

Command-line client for a self-hosted SnapOtter server. It uploads a file to a
tool, follows the job (sync `200` or queued `202`), and saves the result, so
scripts and CI jobs do not have to assemble multipart requests with curl. Batch
runs and the file library work too, so a cron job can process a folder and keep
the results between runs.

The CLI is a thin client over the public API. It does not bundle the image,
media, or document engines.

## Install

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

## Configure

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

## Use

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter batch compress *.jpg -s '{"quality":80}' -o small.zip
snapotter tools --section image
snapotter files list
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

### Pipelines

The API's pipeline endpoint takes the same upload, so `run` can drive it:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Batch

`batch` sends the same settings for every file and saves the ZIP the server
answers with:

```bash
snapotter batch compress *.jpg -s '{"quality":80}' -o small.zip
```

The API answers `200` with the ZIP, or `202` with a job to follow. The CLI
handles both. Per-file failures ride in the ZIP answer's headers: the files that
worked are still saved, the reasons go to stderr, and the exit code stays `0`.
When every file fails the server answers an error instead and the CLI exits `5`.

`batch` applies a single-file tool to each input. Tools that take several files
as one operation (merge, compare, create zip) stay on `run`, which sends every
file to the one endpoint.

A batch can also read files that are already in the library, one `--library`
flag per id:

```bash
snapotter batch compress --library 6f1c8a52-... --library 9a3d1b77-... -o small.zip
```

### File library

```bash
snapotter files list
snapotter files list --search invoice --limit 20 --offset 40 --json
snapotter files upload report.pdf logo.png
snapotter files download 6f1c8a52-... -o results/
snapotter files delete 6f1c8a52-...
```

`files list` prints one line per file: id, size, version, createdAt, name. The
JSON form is the API's own page object (`files`, `total`, `limit`, `offset`).
`files upload` prints one new id per line.

`files download` reads the stored name first, so the file lands under it. With
several ids, `-o` must name a directory; every saved path goes to stdout, one
per line.

`files delete` trashes the whole version chain each id belongs to and prints the
number of rows removed. The server keeps them restorable for its trash grace
period.

### Queued jobs

Long tools, and any tool whose sync window expires, answer `202`. The CLI polls
`GET /api/v1/jobs/:jobId` until the job settles. Use `--timeout` to bound that
wait (default 300 seconds) and `--request-timeout` for each HTTP request
(default 120 seconds).

When a wait times out, the job may still be running. The error carries the id:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON mode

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

Batch success shape (`downloadUrl` is set on the queued path, `null` when the
ZIP came back on the request):

```json
{
  "jobId": "9a3d1b77-...",
  "status": "completed",
  "output": "/abs/path/small.zip",
  "bytes": 91234,
  "downloadUrl": null,
  "fileResults": { "0": "a.jpg", "1": "b.jpg" },
  "fileNotes": {},
  "fileErrors": { "2": { "error": "Unsupported image", "code": "INVALID_IMAGE" } },
  "result": { "processedSize": 91234 }
}
```

`files list --json` returns the API page object unchanged, `files upload --json`
returns `{ "files": [...] }`, `files download --json` returns `{ "files": [ {
"id", "originalName", "output", "bytes" } ] }`, and `files delete --json`
returns `{ "deleted": 1, "ids": ["..."] }`.

Error shape:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Exit codes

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

## Limits

- One file per `run` unless the tool accepts more; pass every file after the
  tool id and the CLI sends them as separate `file` parts. Use `batch` to run a
  single-file tool over many files.
- Batch uploads stop at the server's `MAX_BATCH_SIZE` (default 100) and
  `MAX_UPLOAD_SIZE_MB`. Larger sets need more than one call.
- The whole file, ZIP, or library download is read into memory, so very large
  videos are better sent with `curl` for now.
