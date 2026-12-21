---
description: Install SnapOtter with Docker in one command, sign in, and open your first tool. Covers GPU acceleration, small machines, Docker Compose, and building from source.
i18n_output_hash: 94f48b5cb7e6
i18n_hash_version: 2
---

# Getting Started {#getting-started}

::: tip Try before installing
Explore the full UI at [demo.snapotter.com](https://demo.snapotter.com) - no signup or install required.
:::

## Quick Start {#quick-start}

Run one command:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

Then open [http://localhost:1349](http://localhost:1349) and sign in with `admin` / `admin`. You will be asked to change your password on first login.

Now open a tool. Pick one from the sidebar, or go straight to [Resize](http://localhost:1349/image/resize), drop in an image, and download the result.

That's the whole install. This single container runs everything it needs: with no [`DATABASE_URL`](/guide/configuration#env-database-url) set, it starts its own PostgreSQL and Redis on the loopback interface (embedded mode) and keeps all data in the `SnapOtter-data` volume. It's the fastest way to try SnapOtter or self-host on a homelab. Embedded mode runs as root (the default) and turns off per service as you set `DATABASE_URL` or `REDIS_URL`, so a managed PostgreSQL can sit outside while Redis stays here. For production, use the [Docker Compose stack](#docker-compose), which keeps PostgreSQL and Redis in their own containers.

Job results are not kept in the data volume, so they disappear when the container is replaced (an image upgrade, for example) and their download links stop working. [Keeping job output](/guide/deployment#keeping-job-output) in the Deployment guide shows how to keep them.

::: tip Running on 4 GB of RAM or less
On a Raspberry Pi, an old laptop, or a small VPS, run one job at a time and cap the image thread pool by adding `-e CONCURRENT_JOBS=1 -e MAX_WORKER_THREADS=2` to the command above, and skip the heavy AI bundles. [Low-Resource Setups](/guide/low-resource#tuning-knobs) lists the other limits worth setting and what to expect from constrained hardware.
:::

::: tip Anonymous Product Analytics
SnapOtter includes anonymous product analytics by default. To turn it off, open **Settings → System → Privacy** and switch off **Anonymous Product Analytics**. It stops immediately for the whole instance.

You can also set the environment variable `SNAPOTTER_TELEMETRY=0` (`false` and `off` work too) to disable all telemetry for the instance without a rebuild.

Error monitoring is powered by [Sentry](https://sentry.io), which sponsors SnapOtter through its open-source program.

For details about what is collected, see [What SnapOtter collects](/guide/telemetry).
:::

## GPU Acceleration {#gpu-acceleration}

An NVIDIA GPU makes the heavy AI tools much faster: upscaling (about 47 times), face enhancement (about 12 times), transcription, and background removal (about 4 times each). OCR, face detection, and photo restoration stay CPU-bound, so a GPU doesn't help them. The same image covers both; add `--gpus all`:

```bash
docker run -d --name SnapOtter -p 1349:1349 --gpus all -v SnapOtter-data:/data snapotter/snapotter:latest
```

This needs the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) on the host. Without CUDA, SnapOtter falls back to CPU on its own. Intel/AMD iGPU acceleration through VA-API, Quick Sync, or OpenCL is not supported for AI inference today.

- [Hardware Requirements](/guide/deployment#full-ai-tools-on-nvidia-cuda) has the full GPU and CPU timings, and [Docker Image benchmarks](/guide/docker-tags#benchmarks) the warm and cold-start numbers.
- If AI tools still run on CPU, see [Verify GPU acceleration](/guide/deployment#verify-gpu-acceleration).
- For Compose, use the [NVIDIA CUDA Quick Start](/guide/deployment#quick-start-nvidia-cuda) in the Deployment guide.

## Other Ways to Install {#other-ways-to-install}

### Single Container with Compose {#single-container-compose}

The same embedded-mode container as the Quick Start, written as a Compose file so it's easier to keep track of and change. Save it as `docker-compose.yml` and run `docker compose up -d`:

```yaml
services:
  snapotter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace  # keeps job results across upgrades
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin  # you're asked to change it on first login
    restart: unless-stopped
    # mem_limit: 4g
    # cpus: 2

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
```

Like the `docker run` command, this is meant for trying SnapOtter and small installs. Every setting in [Configuration](/guide/configuration) goes under `environment`.

On Podman with SELinux, see [Podman and SELinux](/guide/deployment#podman-selinux).

### Docker Compose (production) {#docker-compose}

Use the production file maintained and tested with each release instead of copying an abbreviated Compose example from this page:

```bash
install -d -m 700 snapotter && cd snapotter
curl --proto '=https' --tlsv1.2 -fsSLo docker-compose.yml \
  https://raw.githubusercontent.com/snapotter-hq/SnapOtter/v2.4.0/docker/docker-compose.yml

# Keep generated service credentials out of shell history and world-readable files.
umask 077
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
REDIS_PASSWORD="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
  "$POSTGRES_PASSWORD" "$REDIS_PASSWORD" > .env

docker compose -f docker-compose.yml pull
docker compose -f docker-compose.yml up -d --no-build
```

Open [http://localhost:1349](http://localhost:1349) and sign in with `admin` / `admin`.

The canonical [`docker/docker-compose.yml`](https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml) includes all four runtime volumes, health checks, resource limits, durable Redis configuration, pinned database/cache images, and the current container hardening. Change the default admin password immediately after first login. For a reproducible deployment, pin the SnapOtter application image to the release tag or digest you verified instead of following `latest`.

See [Configuration](/guide/configuration) for all environment variables and [Security & Hardening](/guide/security) for secrets, network policy, and backup guidance.

### GitHub Container Registry {#ghcr}

Both Docker Hub and GHCR publish the same image on every release. To pull from GHCR, swap the image name:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data ghcr.io/snapotter-hq/snapotter:latest
```

### Build from Source {#build-from-source}

**Prerequisites:** Node.js 22.22+, pnpm 9+, Docker (for Postgres + Redis), Python 3.11+ (for AI features), Git.

```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker-compose.dev.yml up -d   # start Postgres + Redis
pnpm install
pnpm dev
```

- Frontend: [http://localhost:1351](http://localhost:1351)
- Backend: [http://localhost:13490](http://localhost:13490)

## What You Can Do {#what-you-can-do}

### File Processing (200+ Tools) {#file-processing-200-tools}

| Modality | Count | Example Tools |
|----------|-------|---------------|
| **Image** | 123 | Resize, Crop, Scan Document, Extract Photos, Compress, Signature for Forms, Convert, Remove Background, Upscale, OCR, Annotate, Watermark, Collage, Colorize, GIF Tools, format presets |
| **Video** | 65 | Trim, Crop, Compress, Convert, Merge, Extract Audio, Auto Subtitles, Video to GIF, Resize, Stabilize, format presets |
| **Audio** | 59 | Trim, Merge, Convert, Normalize, Noise Reduction, Transcribe, Pitch Shift, Fade, Ringtone Maker, format presets |
| **PDF & Documents** | 42 | Merge, Split, Compress, OCR, Watermark, Redact, Fill Forms, Rotate, Protect, Repair |
| **Other files** | 35 | CSV to JSON, JSON to XML, Merge CSVs, Split CSV, Create ZIP, Extract ZIP, Chart Maker, YAML/JSON, Convert Font, Proportion Calculator, Base64, CSV / Excel to SQL, Word to PDF, Excel to PDF, format presets |

### Pipelines {#pipelines}

Chain tools into multi-step workflows and apply them to one image or a whole batch:

1. Open **Pipelines** in the sidebar.
2. Add steps (any tool, any settings).
3. Run on a single file - or an entire batch at once.
4. Save the pipeline for later reuse.

Pipelines allow 20 steps by default. Set [`MAX_PIPELINE_STEPS=0`](/guide/configuration#env-max-pipeline-steps) to make the limit unlimited.

### File Library {#file-library}

Every file you process can be saved to your **Files** library. SnapOtter tracks the full version history so you can trace every processing step from the original upload to the final output.

Saving is explicit: results you save to the library are kept until you delete them, while results you process and leave unsaved are cleared automatically after 72 hours (configurable via [`FILE_MAX_AGE_HOURS`](/guide/configuration#env-file-max-age-hours)).

### REST API & API Keys {#rest-api-api-keys}

Every tool is accessible via HTTP:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-api-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800,"height":600,"fit":"cover"}'
```

Generate API keys under **Settings → API Keys**. See the [REST API reference](/api/rest) for all endpoints, or visit [http://localhost:1349/api/docs](http://localhost:1349/api/docs) for the interactive reference.

### Multi-User & Teams {#multi-user-teams}

Enable multiple users with role-based access control:

- **Admin**: full access - manage users, teams, settings, all files/pipelines/API keys
- **User**: use tools, manage own files/pipelines/API keys

Create teams under **Settings → Teams** to group users.

Set [`AUTH_ENABLED=true`](/guide/configuration#env-auth-enabled) (or `false` for single-user/self-use without login).

### Languages {#languages}

The interface is available in 21 languages, including right-to-left support for Arabic. Each user picks a language in Settings, from the globe selector in the footer, or on the login page. Admins set the instance-wide default under Settings → System. The Translation guide lists every supported language.

### Platforms {#platforms}

The app image runs natively on x86-64 and arm64: Intel and AMD servers, Apple Silicon Macs, and 64-bit ARM hosts. 32-bit ARM (armv7) is not supported. Check the hardware requirements in the Deployment guide before you pick a machine.

## Use It From Your Phone {#use-it-from-your-phone}

SnapOtter works in mobile browsers, and you can install it as an app. Open your instance on the phone, then:

- **iPhone / iPad (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** open the browser menu and tap **Install app**.

The installed app opens in its own window, straight to your instance.

One catch: browsers only offer the install prompt over HTTPS. A plain HTTP address on your LAN still works fine in a browser tab; for the real install, put the instance behind a reverse proxy with a certificate (see the [deployment guide](/guide/deployment)).

On phones and tablets, image tools show a **Take photo** button next to the upload button. Shoot a receipt or a whiteboard and it lands straight in the tool.
