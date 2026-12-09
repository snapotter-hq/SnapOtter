# Legacy v2 feature bundles

`docker/feature-manifest.json` publishes the v2 feature bundles from
`deepsafe/feature-bundles`. Those archives predate the v3 OCR runtime and keep
their own naming. This file records the convention that `docker/build-bundle.sh`,
`docker/bundle-archive-name.sh`, the verifiers, the release scripts, and the
manifest share (#4315).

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
