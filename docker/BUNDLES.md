# Legacy v2 feature bundles

`docker/feature-manifest.json` publishes the v2 feature bundles from
`deepsafe/feature-bundles`. Those archives predate the v3 OCR runtime and keep
their own naming. This file records the convention that `docker/build-bundle.sh`,
`docker/bundle-archive-name.sh`, the verifiers, the release scripts, and the
manifest share (#4315).

## Pins and published archives

`packages` describes how to build the next revision. `archives` points at what
users download today. A dependency bump (torch cu126 to cu128, for example)
changes the pins before the rebuilt archive is published, so an image can keep
running the previous archives until the new revision is uploaded. Bump the
`archives` entry in the same change as the upload, and never point it at a file
that is not published.

A new bundle can land its manifest definition before its first archive exists.
Set `"archives": {}` and `"pendingPublication": true` in that change, so the
installer refuses it with "no archives" and the archive tests skip it. Fill in
both architectures, record the measured sizes, and remove the flag in the
publish change. `blip-image-captioning` was the first bundle in this state and
`stem-separation` is the second.

## Archive names

| Revision | Archive name |
| --- | --- |
| first published build (r1) | `<bundleId>-<arch>.tar.gz` |
| r2 and later | `<bundleId>-<arch>-rN.tar.gz` |

`<arch>` is `amd64-gpu` or `arm64-cpu`. Every archive has a sibling
`<archive>.sha256` holding the hex SHA-256 digest.

Revision 1 has no suffix because those archives were published before the
suffix existed, and a published object is never renamed or overwritten. A
rebuild takes the next `N` and a new manifest entry:

```json
"archives": {
  "amd64-gpu": {
    "file": "v2.0.0/background-removal-amd64-gpu-r4.tar.gz",
    "sha256": "2e895a42224ae379d204f0229c07b41111f9dd77a6b535e7f33b0d206e335c83"
  }
}
```

The full path in the manifest is relative to the bundle repo
(`v<imageVersion>/<archive name>`). The name after the last slash is the one
the scripts below produce and read.

## Build

```bash
# First publish of a bundle: revision 1, unsuffixed.
docker/build-bundle.sh background-removal amd64-gpu /tmp/bundles

# A rebuild: revision 4, suffixed.
docker/build-bundle.sh background-removal amd64-gpu /tmp/bundles --revision 4
```

Run it inside the release image with `--entrypoint bash` and mount the whole
`docker/` directory: the script sources `docker/bundle-archive-name.sh` and
`docker/bundle-delta.py`. The OCR runtime is not a v2 bundle, so it rejects
`--revision` and keeps its own `v3/` naming.

## Verify

```bash
# One bundle at one revision.
docker/verify-bundle.sh background-removal amd64-gpu 4

# Every bundle for an arch layered into one shared venv.
docker/verify-bundle-compatibility.sh amd64-gpu /tmp/bundles
docker/verify-bundle-compatibility.sh amd64-gpu /tmp/bundles 4
```

## Install bundles without an admin session (#1048)

The Settings button and the admin install routes both need a signed-in admin
and a running server. For an unattended host there are two paths that skip
both, and both use the same installer, the same checksums and signatures, and
the same OCR runtime handshake as the route.

**At boot**, set `AI_PRELOAD_BUNDLES` to `all` or a comma-separated list of ids:

```bash
# docker/docker-compose.yml reads it from your shell or Compose `.env`
AI_PRELOAD_BUNDLES=all docker compose -f docker/docker-compose.yml up -d
```

The queue starts after the server is listening, so the health endpoint answers
while the downloads run. An already-installed bundle is a no-op on the next
restart. An unknown id stops the boot at config parse rather than installing
nothing. `all` includes `ocr`, which is skipped with a log line when the host
fails its signed runtime preflight (no AVX, too little memory) instead of
failing the boot. The reset route answers 409 while any install is running,
including a preload; unset the variable and restart to stop future ones.

**One-off**, with the server stopped or with an idle one:

```bash
docker exec snapotter snapotter-features preload --bundles all
docker exec snapotter snapotter-features preload --bundles background-removal,ocr
docker exec snapotter snapotter-features preload --dry-run --bundles all
```

The command queues through the same in-process FIFO queue and waits for every
installer child it started. It exits non-zero when an install failed and prints
the error. `--dry-run` reads the same preflight checks and prints what would be
queued without downloading.

Native builds call the same entrypoint:

```bash
pnpm --filter @snapotter/api features:preload --bundles all
```

These are long downloads: the manifest sizes add up to tens of gigabytes. The
boot path logs the projected byte total the manifest reports before it starts.
On a bare-metal or LXC install the bundles are a delta over an existing
`/opt/venv` (see #796), so preload behaves differently there than in the
container, where the venv is baked into the image.


`verify-bundle.sh` and `verify-bundle-compatibility.sh` take the revision as an
optional final argument. Revision 1 reads the unsuffixed name. Without an
argument, the compatibility verifier accepts either form and fails when one
bundle/arch has more than one archive in the directory, so a stale build cannot
stand in for the revision under test.

`docker/verify-model-bundle-runtime.sh` still reads a caller-named
`<bundleId>-<arch>.tar.gz`. `scripts/ai-bundles/run-published-model-bundles.sh`
downloads the manifest object and saves it under that name; it is not pointed
at a revision-suffixed file directly.

## Upload

Publish each archive under exactly the name the manifest records for it, to the
immutable `v<imageVersion>/` prefix in `bundleRepo`. Record the digest and the
compressed and extracted sizes in the same manifest entry. Never overwrite an
existing object: bump the revision on the next build instead.
