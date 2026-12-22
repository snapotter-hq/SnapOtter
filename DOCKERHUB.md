# SnapOtter

![SnapOtter, the open-source file toolkit](https://raw.githubusercontent.com/snapotter-hq/SnapOtter/main/branding/social-preview.png)

**A free, privacy-friendly alternative to online file tools.** Compress, convert, OCR, remove backgrounds and transcribe PDFs, images, video and audio on your own server instead of uploading them to websites. 200+ tools and local AI, through a web UI, REST API and pipelines. This is the server image; SnapOtter also has free desktop apps for [Windows, macOS and Linux](https://snapotter.com/download).

[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-blue)](https://github.com/snapotter-hq/SnapOtter/blob/main/LICENSE)
[![Website](https://img.shields.io/badge/Website-snapotter.com-blue?logo=googlechrome&logoColor=white)](https://snapotter.com)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Try%20it-blue?logo=googlechrome&logoColor=white)](https://demo.snapotter.com)
[![Docs](https://img.shields.io/badge/Docs-docs.snapotter.com-blue)](https://docs.snapotter.com)
[![Discord](https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white)](https://discord.gg/hr3s7HPUsr)
[![GitHub](https://img.shields.io/badge/GitHub-snapotter--hq%2FSnapOtter-181717?logo=github)](https://github.com/snapotter-hq/SnapOtter)

> **SnapOtter 2.4 is out.** The `latest` tag points at `2.4.0`. It fixes a high-severity advisory (GHSA-jh4x-x7c5-v6vh) that let anyone with a job id download batch, pipeline and PDF-to-image results, so upgrade if other people use your instance. It also adds Optimize SVG, PDF to Markdown, Convert Font, Convert Subtitles and Resize PDF Pages, keeps animation when converting to AVIF, detects NVIDIA GPUs under WSL2, and gives back about 2 GB of RAM while AI tools sit idle. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.4.0).

## What is SnapOtter?

SnapOtter is a privacy-first alternative to cloud file-processing services. Convert, compress, edit, and transform files in your browser while the work happens on a server you control. Your files go to your own server and no one else, with no per-file pricing and no SaaS lock-in. Analytics and crash reports are on by default and an admin can turn them off in Settings. If you just want it on your own computer, there's no Docker to run: download the [desktop app](https://snapotter.com/download). It runs as a single container (embedded PostgreSQL 17 and Redis 8) or as a small Docker Compose stack for production, and works on AMD64 and ARM64.

![SnapOtter dashboard](https://raw.githubusercontent.com/snapotter-hq/SnapOtter/main/branding/dashboard.gif)

## Quick start

One command, no setup. The container starts an embedded PostgreSQL 17 and Redis 8 on the loopback interface and keeps all data in the `SnapOtter-data` volume:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

The same image is also published to GHCR as `ghcr.io/snapotter-hq/snapotter:latest`. Embedded mode turns off automatically as soon as you set `DATABASE_URL`, so moving to the Compose stack later is just a config change.

Open `http://localhost:1349` and log in.

| Field    | Value   |
|----------|---------|
| Username | `admin` |
| Password | `admin` |

You will be asked to change your password on first login.

### Production: Docker Compose

For production, run PostgreSQL and Redis in their own containers. Save this as `compose.yaml`:

```yaml
services:
  snapotter:
    image: snapotter/snapotter:latest
    ports: ["1349:1349"]
    environment:
      # Requests are served by a role that can only read and write rows. The
      # owner connects only during boot, to migrate and to grant.
      DATABASE_URL: postgres://${POSTGRES_APP_USER:-snapotter_app}:${POSTGRES_APP_PASSWORD:-snapotter_app}@postgres:5432/${POSTGRES_DB:-snapotter}
      DATABASE_MIGRATION_URL: postgres://${POSTGRES_USER:-snapotter}:${POSTGRES_PASSWORD:-snapotter}@postgres:5432/${POSTGRES_DB:-snapotter}
      REDIS_URL: redis://redis:6379
    volumes:
      - SnapOtter-data:/data
    depends_on: [postgres, redis]
    restart: unless-stopped
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: ${POSTGRES_USER:-snapotter}
      # Change this and POSTGRES_APP_PASSWORD for any non-local deployment.
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-snapotter}
      POSTGRES_DB: ${POSTGRES_DB:-snapotter}
    volumes: ["SnapOtter-pgdata:/var/lib/postgresql/data"]
    restart: unless-stopped
  redis:
    image: redis:8-alpine
    volumes: ["SnapOtter-redisdata:/data"]
    restart: unless-stopped
volumes:
  SnapOtter-data:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

Then start the stack:

```bash
docker compose up -d
```

The first boot seeds an admin account from `DEFAULT_USERNAME` and `DEFAULT_PASSWORD`, both `admin` unless you set them. Set `DEFAULT_PASSWORD` on the `snapotter` service before the first start of any non-local deployment.

## Supported tags and platforms

| Tag | Description |
|-----|-------------|
| `latest` | Latest release |
| `2.4.0` | Exact version |
| `2.4` | Latest patch in the 2.4.x line |
| `2` | Latest minor in the 2.x line |

| Architecture | GPU support | Notes |
|--------------|-------------|-------|
| `linux/amd64` | NVIDIA CUDA | Full CUDA acceleration for AI tools |
| `linux/arm64` | CPU only | Raspberry Pi 4/5, Apple Silicon via Docker Desktop |

Since 2.4.0 the `linux/arm64` image runs Ubuntu 24.04 with Python 3.12, the same as `linux/amd64`. If you had AI features installed on arm64, reinstall them from **Settings → AI Features** after upgrading. The app warns you when a feature needs it.

The same image runs on CPU or NVIDIA CUDA. Intel/AMD iGPU acceleration through VA-API, Quick Sync, or OpenCL is not supported for AI inference today; those systems run AI tools on CPU. See [Docker Tags](https://docs.snapotter.com/guide/docker-tags) for benchmarks and version-pinning details.

## Features

- **200+ tools across 5 modalities**
  - **Image (123):** resize, crop, scan documents, extract photos from scans, compress, convert, set print DPI, sign forms, watermark, annotate screenshots, color adjust, beautify screenshots, generate memes, vectorize, optimize SVG, GIF tools, find duplicates, passport photos, alt text for accessibility, and more. Supports 55+ input formats (including 23 camera RAW formats) and 17 output formats.
  - **Video (65):** convert, compress, trim, resize, crop, merge, video-to-GIF, extract audio, stabilize, change FPS, interpolate frames, AI upscale, burn, extract or convert subtitles, and more.
  - **Audio (59):** convert, trim, normalize, volume, fade, pitch shift, silence removal, noise reduction, merge or split, waveform, separate vocals and instruments into stems, and more.
  - **Documents / PDF (41):** merge, split, compress, convert (Word, Excel, PowerPoint, EPUB), fill or flatten forms, protect or unlock, redact, watermark, page numbers, multi-tool page editor, OCR, PDF to Excel, PDF to Markdown, extract the embedded images, resize pages to 4x6 shipping labels, and more.
  - **Files (35):** Word to Markdown conversion, CSV, JSON, XML, and YAML conversion, CSV merge or split, spreadsheet to SQL, chart maker, font conversion, text case conversion, proportion calculator, unlock Office files, ZIP create or extract, merge text files, Base64 text encode or decode.
- **Image editor:** layer-based editor with brushes, shapes, adjustments, filters, curves, and keyboard shortcuts. Runs in your browser, processes on your hardware.
- **Local AI:** remove backgrounds, upscale images, restore and colorize old photos, erase objects, blur faces, enhance faces, extract text (OCR from images and PDFs), transcribe audio, auto-generate video subtitles, expand canvas, and fix transparency. All on your hardware, no internet required. Built-in Fast OCR adds about 25 MiB to the official image; the optional accuracy pack installs on demand.
- **OIDC / SSO:** log in with Google, GitHub, Okta, or any OpenID Connect provider.
- **21 languages:** including Arabic (with RTL support), Chinese (Simplified and Traditional), French, German, Hindi, Japanese, Korean, Portuguese, Russian, Spanish, and more.
- **Pipelines:** chain tools into reusable workflows, 20 steps by default (`MAX_PIPELINE_STEPS`). Import and export as JSON. Batch size is unlimited in this image (`MAX_BATCH_SIZE=0`).
- **REST API:** every tool available via API with API key auth. Interactive docs at `/api/docs`.
- **Privacy first:** your files never leave your network. Anonymous product analytics (which tools are used and which errors happen, never file data) are on by default. An admin can turn them off instance-wide in Settings, set `SNAPOTTER_ANALYTICS_DEFAULT=off` to start a new instance with them off, or set `ANALYTICS_ENABLED=false` to disable them completely.

## Configuration

Common environment variables (set on the `snapotter` service). Use `0` for unlimited or auto where noted.

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | (unset) | PostgreSQL connection string, and the connection every request is served on. Required for the Compose stack. Leave it and `REDIS_URL` unset and the container runs its own PostgreSQL and Redis. |
| `DATABASE_MIGRATION_URL` | (unset) | Privileged connection for migrations and grants, opened at boot and closed before the first request. Set it and `DATABASE_URL` becomes a role that can only read and write rows. Leave it unset to run single-role. |
| `REDIS_URL` | (unset) | Redis connection string. Same rule as `DATABASE_URL`. |
| `AUTH_ENABLED` | `true` | Set `false` to run without login. Visitors then run as the `ANONYMOUS_ROLE` user, admin by default. Set `optional` to keep the app open without a login while a sign-in entry in the top nav still lets an admin sign in and back out. Set `sso` to turn off local password sign-in and redirect the login page to your OIDC or SAML provider; configure that provider first. |
| `SSO_BREAK_GLASS_UNTIL` | (empty) | Recovery window for `AUTH_ENABLED=sso`. A future ISO 8601 timestamp with a timezone, such as `2026-12-31T18:00:00Z`, lets admin accounts sign in with a local password at `/login?local=1` until then. Other accounts stay blocked. It expires on its own and needs a restart to change. Clear it after the provider works. |
| `ANONYMOUS_ROLE` | `admin` | Role for the no-login anonymous user. A restricted role such as `user` runs tools without instance settings or the shared file library. |
| `DEFAULT_USERNAME` | `admin` | Initial admin username. |
| `DEFAULT_PASSWORD` | `admin` | Initial admin password. Change this for any non-local deployment. |
| `MAX_UPLOAD_SIZE_MB` | `0` | Max upload size in MB. `0` is unlimited. |
| `MAX_BATCH_SIZE` | `0` | Max files per batch. `0` is unlimited. |
| `MAX_WORKSPACE_SIZE_GB` | `0` | Cap in GB on stored uploads and results. `0` is unlimited. |
| `CONCURRENT_JOBS` | `0` | Worker concurrency. `0` auto-detects from CPU. |
| `PROCESSING_TIMEOUT_S` | `0` | Timeout in seconds for each call into the AI sidecar. `0` is unlimited. Image, PDF and media jobs use `JOB_TIMEOUT_FAST_S` (120) and `JOB_TIMEOUT_LONG_S` (7200) instead. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Seconds the AI processes stay loaded after the last AI request before they exit and free their memory. `0` keeps them running. |
| `RATE_LIMIT_PER_MIN` | `1000` | API requests per minute per client. `0` disables the limit. |
| `SESSION_DURATION_HOURS` | `168` | Login session length in hours. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Which peers may set the client IP via `X-Forwarded-For`. Private-network peers only by default, so a reverse proxy on a Docker network or a LAN is believed and a public client's forged header is not. Set `true` only if a proxy you control sits in front on a public address. |
| `ANALYTICS_ENABLED` | `true` | Set `false` to disable anonymous product analytics entirely. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Set `off` before the first boot to start a new instance with analytics switched off. An admin can still change it later. |
| `EXTERNAL_URL` | | Public URL of the instance, required for OIDC redirects. |
| `SQLITE_MIGRATE_PATH` | | Path to a 1.x SQLite database to import on first boot. |

OIDC, SSO, S3 storage, and the full variable reference are documented in [Configuration](https://docs.snapotter.com/guide/configuration) and [OIDC / SSO](https://docs.snapotter.com/guide/oidc).

## Volumes

| Path | Purpose |
|------|---------|
| `/data` | AI models and persistent user files; in single-container mode also the embedded PostgreSQL and Redis data. Back this up. |
| `/tmp/workspace` | Temporary processing files and job output (auto-cleaned). Not part of `/data`: without a mount here, results are lost when the container is replaced. |

In the Compose stack, PostgreSQL and Redis keep their own volumes (`SnapOtter-pgdata`, `SnapOtter-redisdata`).

## Ports

| Port | Purpose |
|------|---------|
| `1349` | Web UI and REST API |

## NVIDIA CUDA acceleration

The `amd64` image bundles CUDA. With an NVIDIA GPU and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) installed, add this to the `snapotter` service to accelerate background removal, upscaling, and transcription. OCR remains CPU-based and works unchanged on the same host:

```yaml
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: 1
              capabilities: [gpu]
```

The image auto-detects NVIDIA CUDA at runtime and falls back to CPU when CUDA is unavailable. Mapping `/dev/dri` for Intel or AMD GPUs does not accelerate SnapOtter AI tools today. Benchmarks are in [Docker Tags](https://docs.snapotter.com/guide/docker-tags).

## Upgrading from SnapOtter 1.x

v1.x stored data in SQLite. Back up the whole `/data` volume before you start, not just `snapotter.db`: 1.x runs SQLite in WAL mode, so most of your recent data is sitting in `snapotter.db-wal`. Then set `SQLITE_MIGRATE_PATH=/data/snapotter.db` on the `snapotter` service for the first boot and remove the variable once the migration succeeds. Your files and settings are preserved. Full walkthrough: [Upgrading from 1.x](https://docs.snapotter.com/guide/upgrading).

## Documentation

- [Getting Started](https://docs.snapotter.com/guide/getting-started)
- [Configuration](https://docs.snapotter.com/guide/configuration)
- [Deployment](https://docs.snapotter.com/guide/deployment)
- [Docker Tags and GPU](https://docs.snapotter.com/guide/docker-tags)
- [OIDC / SSO](https://docs.snapotter.com/guide/oidc)
- [REST API](https://docs.snapotter.com/api/rest)
- [Source on GitHub](https://github.com/snapotter-hq/SnapOtter)
- [Report an issue](https://github.com/snapotter-hq/SnapOtter/issues)

## License

Dual-licensed under [AGPLv3](https://github.com/snapotter-hq/SnapOtter/blob/main/LICENSE) and a commercial license. Use, modify, and self-host freely under the AGPLv3; if you run a modified version as a network service, you must make your source available under the AGPLv3. For proprietary or SaaS use where source disclosure is not suitable, a commercial license is available. Contact contact@snapotter.com.
