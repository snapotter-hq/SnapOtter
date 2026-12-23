---
description: Deploy SnapOtter to production with Docker. Hardware requirements, GPU setup, and reverse proxy configs for Nginx, Traefik, and Cloudflare.
---

# Deployment {#deployment}

SnapOtter deploys as a 3-container Docker Compose stack: the SnapOtter app image, PostgreSQL 17, and Redis 8. The app image supports **linux/amd64** (with NVIDIA CUDA for AI acceleration) and **linux/arm64** (CPU), so it runs natively on Intel/AMD servers, Apple Silicon Macs, and ARM devices like the Raspberry Pi 4/5. Intel/AMD iGPU acceleration through VA-API, Quick Sync, or OpenCL is not supported for AI inference today.

See [Docker Image](./docker-tags) for GPU setup, Docker Compose examples, and version pinning.

## Quick Start (CPU) {#quick-start-cpu}

```yaml
# docker-compose.yml - Copy this file and run: docker compose up -d
services:
  SnapOtter:
    image: snapotter/snapotter:latest    # or ghcr.io/snapotter-hq/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"                # Web UI + API
    volumes:
      - SnapOtter-data:/data           # AI models, user files (PERSISTENT)
      - SnapOtter-workspace:/tmp/workspace  # Temp processing files (can be tmpfs)
    environment:
      # --- Authentication ---
      - AUTH_ENABLED=true          # Set to false to disable login entirely
      - DEFAULT_USERNAME=admin     # First-run admin username
      - DEFAULT_PASSWORD=admin     # First-run admin password (you'll be forced to change it)

      # --- Database + Queue ---
      # Requests are served by a role that can only read and write rows. The
      # owner connects only during boot, to migrate and to grant. Set
      # POSTGRES_APP_PASSWORD and POSTGRES_PASSWORD for any non-local deployment.
      - DATABASE_URL=postgres://${POSTGRES_APP_USER:-snapotter_app}:${POSTGRES_APP_PASSWORD:-snapotter_app}@postgres:5432/${POSTGRES_DB:-snapotter}
      - DATABASE_MIGRATION_URL=postgres://${POSTGRES_USER:-snapotter}:${POSTGRES_PASSWORD:-snapotter}@postgres:5432/${POSTGRES_DB:-snapotter}
      - REDIS_URL=redis://redis:6379

      # --- Limits (set 0 for unlimited) ---
      # - MAX_UPLOAD_SIZE_MB=100   # Per-file upload limit in MB
      # - MAX_BATCH_SIZE=100       # Max files per batch request
      # - RATE_LIMIT_PER_MIN=1000  # API rate limit per IP, default shown (0 = disabled)
      # - MAX_USERS=0              # Max user accounts

      # --- Networking ---
      # - TRUST_PROXY=loopback,linklocal,uniquelocal  # Which peers may set the client IP via X-Forwarded-For (default shown)

      # --- Bind mount permissions ---
      # - PUID=1000                # Match your host user's UID (run: id -u)
      # - PGID=1000                # Match your host user's GID (run: id -g)

      # --- Engines (empty = the image's own binaries, see Configuration) ---
      - FFMPEG_PATH=${FFMPEG_PATH:-}
      - FFPROBE_PATH=${FFPROBE_PATH:-}
      - QPDF_PATH=${QPDF_PATH:-}
      - SOFFICE_PATH=${SOFFICE_PATH:-}
      - PDFCPU_PATH=${PDFCPU_PATH:-}
      - GS_PATH=${GS_PATH:-}
      - PANDOC_PATH=${PANDOC_PATH:-}
      - TESSERACT_PATH=${TESSERACT_PATH:-}
      - CAIRE_PATH=${CAIRE_PATH:-}
      - SNAPOTTER_FONT_FILE=${SNAPOTTER_FONT_FILE:-}
      - SNAPOTTER_FONT_FAMILY=${SNAPOTTER_FONT_FAMILY:-}
      - SNAPOTTER_HW_ACCEL=${SNAPOTTER_HW_ACCEL:-}  # nvenc|vaapi, needs your own ffmpeg build
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:$${PORT:-1349}/api/v1/health"]
      interval: 30s
      timeout: 5s
      start_period: 60s
      retries: 3
    shm_size: "2gb"            # Needed for Python ML shared memory
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

  postgres:
    image: postgres:17-alpine
    container_name: SnapOtter-postgres
    environment:
      # These describe the owner. The app's own role (POSTGRES_APP_USER,
      # POSTGRES_APP_PASSWORD) is created by SnapOtter at boot, so Postgres is
      # not told about it here.
      POSTGRES_USER: ${POSTGRES_USER:-snapotter}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-snapotter}     # Change this for non-local deployments
      POSTGRES_DB: ${POSTGRES_DB:-snapotter}
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-snapotter} -d ${POSTGRES_DB:-snapotter}"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 15s

  redis:
    image: redis:8-alpine
    container_name: SnapOtter-redis
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 10s

volumes:
  SnapOtter-data:       # Named volume - Docker manages permissions automatically
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

```bash
docker compose up -d
```

The app is then available at `http://localhost:1349`.

The stack above connects as the database owner. From SnapOtter 2.3.0 you can serve requests on a role that only reads and writes rows; see [Least-privilege roles](./database#least-privilege-roles).

> **Docker Hub rate limits?** Replace `snapotter/snapotter:latest` with `ghcr.io/snapotter-hq/snapotter:latest` to pull from GitHub Container Registry instead. Both registries receive the same image on every release.

## Quick Start (NVIDIA CUDA) {#quick-start-nvidia-cuda}

For NVIDIA CUDA acceleration on supported AI tools (background removal, upscaling, face enhancement):

```yaml
# docker-compose-gpu.yml - Requires: NVIDIA GPU + nvidia-container-toolkit
# Install toolkit: https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin
      # Runtime role (rows only) and the boot-only owner connection. See the CPU
      # example above.
      - DATABASE_URL=postgres://${POSTGRES_APP_USER:-snapotter_app}:${POSTGRES_APP_PASSWORD:-snapotter_app}@postgres:5432/${POSTGRES_DB:-snapotter}
      - DATABASE_MIGRATION_URL=postgres://${POSTGRES_USER:-snapotter}:${POSTGRES_PASSWORD:-snapotter}@postgres:5432/${POSTGRES_DB:-snapotter}
      - REDIS_URL=redis://redis:6379
      # Engines (empty = the image's own binaries, see Configuration)
      - FFMPEG_PATH=${FFMPEG_PATH:-}
      - FFPROBE_PATH=${FFPROBE_PATH:-}
      - QPDF_PATH=${QPDF_PATH:-}
      - SOFFICE_PATH=${SOFFICE_PATH:-}
      - PDFCPU_PATH=${PDFCPU_PATH:-}
      - GS_PATH=${GS_PATH:-}
      - PANDOC_PATH=${PANDOC_PATH:-}
      - TESSERACT_PATH=${TESSERACT_PATH:-}
      - CAIRE_PATH=${CAIRE_PATH:-}
      - SNAPOTTER_FONT_FILE=${SNAPOTTER_FONT_FILE:-}
      - SNAPOTTER_FONT_FAMILY=${SNAPOTTER_FONT_FAMILY:-}
      - SNAPOTTER_HW_ACCEL=${SNAPOTTER_HW_ACCEL:-}  # nvenc|vaapi, needs your own ffmpeg build
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:$${PORT:-1349}/api/v1/health"]
      interval: 30s
      timeout: 5s
      start_period: 60s
      retries: 3
    shm_size: "2gb"                # Required for PyTorch CUDA shared memory
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all           # Or set to 1 for a specific GPU
              capabilities: [gpu]
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

  postgres:
    image: postgres:17-alpine
    container_name: SnapOtter-postgres
    environment:
      # These describe the owner. The app's own role (POSTGRES_APP_USER,
      # POSTGRES_APP_PASSWORD) is created by SnapOtter at boot, so Postgres is
      # not told about it here.
      POSTGRES_USER: ${POSTGRES_USER:-snapotter}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-snapotter}     # Change this for non-local deployments
      POSTGRES_DB: ${POSTGRES_DB:-snapotter}
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-snapotter} -d ${POSTGRES_DB:-snapotter}"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 15s

  redis:
    image: redis:8-alpine
    container_name: SnapOtter-redis
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 10s

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

```bash
docker compose -f docker-compose-gpu.yml up -d
```

### Verify GPU acceleration {#verify-gpu-acceleration}

Check CUDA detection in the logs:

```bash
docker logs SnapOtter 2>&1 | head -20
# Look for: [gpu] CUDA available via torch
```

If AI tools run on CPU even though `--gpus all` and the NVIDIA Container Toolkit are set up correctly, reinstall the affected bundle (for example Background Removal) from **Settings → AI Features**. The installer restores the GPU build of ONNX Runtime, which a CPU-only build pulled in by another bundle (such as transcription) can otherwise shadow in the shared AI environment. If reinstalling from the UI doesn't restore GPU on an older image, see the manual repair in [issue #490](https://github.com/snapotter-hq/SnapOtter/issues/490).

## Proxmox LXC {#proxmox-lxc}

The Proxmox LXC installer is maintained in the [community-scripts](https://community-scripts.org) project, not in this repository. It doesn't use the `admin` / `admin` defaults from the Docker examples. The install generates a random 20 character password for the `admin` user and saves it inside the container. Open a shell in the container and run:

```bash
cat ~/snapotter.creds
```

The same value sits in `DEFAULT_PASSWORD` in `/opt/snapotter_data/.env`. That variable only seeds the account on first run, so if you've since changed the password in the app, the file no longer matches it.

## Appdonia {#appdonia}

[![Deploy on Appdonia](https://appdonia.com/images/badges/deploy-on-appdonia.svg)](https://appdonia.com/self-host/snapotter)

[Appdonia](https://appdonia.com/self-host/snapotter) installs SnapOtter on your own server with the same three containers as the Compose stack above (SnapOtter, PostgreSQL 17, Redis 8). The template is maintained by Appdonia, not in this repository.

It doesn't use the `admin` / `admin` defaults. Each install generates a random admin password and random PostgreSQL and Redis passwords, and the app gets an HTTPS address. The admin username and password are shown in the install's settings on Appdonia; the password only seeds the account on first run, so change it later in SnapOtter itself.

## Managed PostgreSQL with the in-container Redis {#managed-postgres-embedded-redis}

Some platforms cannot host the embedded PostgreSQL: its data directory needs a local POSIX filesystem, and an SMB or NFS volume fails or corrupts it. Azure Container Apps is one. On those, run the single container with `DATABASE_URL` pointing at a managed PostgreSQL and leave `REDIS_URL` unset. The container starts only Redis and the app, skips `initdb`, and never writes `/data/postgres`, while the volume still holds files, logs, and the AI venv. A boot that finds its data directory on SMB/CIFS stops with an error that names `DATABASE_URL`.

## Hardware Requirements {#hardware-requirements}

These numbers come from benchmarks across a range of systems, from a modern amd64 workstation with an NVIDIA RTX 4070 down to a Raspberry Pi, running the whole tool catalog on each and sweeping Docker resource limits to find the real floor.

Running at the small end of these tiers (a Pi, an old laptop, a 2 GB VPS)? [Low-Resource Setups](/guide/low-resource) turns these numbers into a concrete walkthrough with tuned caps.

### Quick Reference {#quick-reference}

| Tier | Use Case | CPU | RAM | GPU | Storage |
|------|----------|-----|-----|-----|---------|
| Minimum | Non-AI tools (image, files, light PDF) plus built-in Fast OCR and face detection; single user; small batches | 2 cores | 2 GB | None | ~7 GB |
| Recommended | All five modalities incl. video, PDF, and standard AI bundles on CPU; batches; a few users | 4 cores | 4 GB (8 GB for HQ inpainting) | None | ~30 GB |
| Full | Everything at speed incl. GPU AI; large batches; many users | 6-8 cores | 8 GB | NVIDIA 8 GB+ VRAM (12 GB comfortable) | ~35 GB |

**Architecture: 64-bit only** (`linux/amd64` or `linux/arm64`). SnapOtter runs natively on Intel/AMD servers, Apple Silicon Macs, and 64-bit ARM boards including the **Raspberry Pi 4 and 5** (4-8 GB). It does **not** run on 32-bit ARM (`armv7`/`armhf`; no image is built for it), nor on 512 MB-class boards such as the Pi Zero, which are below the memory floor (see below).

Since 2.4.0 the `linux/arm64` image runs Ubuntu 24.04 with Python 3.12, the same as `linux/amd64`. If you had AI features installed on arm64, reinstall them from **Settings → AI Features** after upgrading. The app warns you when a feature needs it.

### Minimum (image, files, and light PDF tools; no AI) {#minimum-image-files-and-light-pdf-tools-no-ai}

| Resource | Requirement |
|---|---|
| CPU | 2 cores |
| RAM | 2 GB |
| Disk | ~5.5 GB (image) + data volume |
| GPU | Not required |

All 222 non-AI catalog tools - image (resize, crop, convert, compress, adjust, watermark), video (trim, mute, remux), audio (convert, normalize, trim), PDF (merge, split, compress, rotate, protect), file conversions, and dedicated conversion presets - run on modest hardware. Most operations finish in well under a second even on a large file: a 2.7 MB image resizes in ~0.05 s and re-encodes to WebP in ~2 s.

The memory floor is real, from a Docker resource-limit sweep: **512 MB cannot start the stack** (even a single image resize is killed), **1 GB** handles single-file operations but a multi-file batch runs out of memory, and **2 GB / 2 cores** is the smallest configuration that handles non-AI batches comfortably. Built-in Fast OCR and the `face-detection` bundle also fit inside 2 GB, whereas the larger AI bundles (Whisper, LaMa/DDColor, rembg, RealESRGAN, photo restoration, and SD1.5 HQ inpainting) need 4 to 8 GB of RAM and are refused up front when free memory is below their per-bundle floor.

```yaml
deploy:
  resources:
    limits:
      cpus: '2'
      memory: 2G
```

**The one CPU-heavy exception is video re-encoding.** Stream-copy operations (trim, mute, container remux) are instant, but transcoding to a different codec is CPU-bound. A 1080p / 45-second clip re-encoded to VP9 (WebM) takes roughly **~40 s** on a fast modern CPU, ~45 s on Apple Silicon, ~80 s on an older mobile 4-core, and **~130 s** on an older 4-core server. If your workload is video-heavy, prioritize CPU cores and clock speed, or raise the container's `cpus:` limit. The shipped compose caps the app at 4 cores by default (8 on the GPU compose).

### Recommended (AI tools on CPU) {#recommended-ai-tools-on-cpu}

| Resource | Requirement |
|---|---|
| CPU | 4 cores |
| RAM | 4 GB |
| Disk | 3 GB (image) + about 20 GB (all optional AI packs) + workspace |
| GPU | Not required (CPU fallback) |

**Installing and running the larger AI bundles is what pushes the recommendation to 4 GB of RAM.** With no optional packs installed the app idles around 360 MB. Legacy Python tools share a sidecar, while accurate OCR uses a dedicated long-lived dispatcher pinned to the active immutable generation. Before activation, the installer runs a smoke test on the candidate. It then atomically switches to the new dispatcher and drains the prior dispatcher before garbage collection. Every official accurate-OCR artifact must pass its worst-case release suite inside a 4 GiB cgroup, while the 4 GB host recommendation leaves headroom for the Node.js application, Postgres, Redis, queues, and concurrent work.

Most AI tools are perfectly usable on CPU; a couple really want a GPU. Measured on a modern 4-core CPU:

| AI Tool | CPU Time | Usable on CPU? |
|---|---|---|
| Face detection (blur-faces, smart-crop, red-eye), noise-removal | under 1 s | Yes |
| OCR, transcription, subtitles | 1-3 s | Yes |
| Colorize, face enhancement | ~10 s | Yes |
| Background removal / replace / blur | ~29 s | Yes (you'll wait) |
| AI upscale (RealESRGAN) | ~33 s small; minutes on large images | Marginal, GPU strongly recommended |
| Photo restoration (full pipeline) | several minutes | No, needs a GPU or a fast many-core CPU |

SnapOtter intentionally does not bake these model downloads into the Docker image. AI bundles are pulled only when an admin enables the related tool, stored in the persistent `/data/ai` volume, and shared by every tool that depends on the same model stack. This keeps the final container image small while still letting a full AI installation reach the larger storage numbers below.

Some tools depend on more than one shared bundle. For example, Passport Photo needs both `background-removal` and `face-detection`; if `background-removal` is already installed, enabling Passport Photo only downloads the missing `face-detection` bundle. The same reuse applies across all AI tools.

Optional AI pack storage and CPU memory floors (SnapOtter checks available memory before dispatching to the Python sidecar and refuses runs below the bundle's free-memory floor immediately):

| Bundle | Download Size | CPU Memory Floor |
|---|---|---|
| Face detection | 30-60 MB | 2 GB host RAM (~0.5 GB free) |
| Transcription | 800-900 MB | 4 GB host RAM (~2 GB free) |
| Object eraser + Colorize | 1-2 GB | 4 GB host RAM (~2 GB free) |
| Accurate OCR (`balanced`/`best`) | ~208-234 MiB download / ~409-488 MiB installed | 4 GiB configured effective memory (`fast` runs on 2 GB) |
| Background removal | 4-5 GB | 4 GB host RAM (~2.5 GB free) |
| Upscale + Face enhance + Noise removal | 5-6 GB | 4 GB host RAM (~2.5 GB free) |
| AI alt text (`blip-image-captioning`) | 2-3 GB | 4 GB host RAM (~3 GB free) |
| Stem separation (`stem-separation`) | 2-3 GB | 4 GB host RAM (~4 GB free) |
| Photo restoration | 4-5 GB | 4 GB host RAM (~3 GB free) |
| High-Quality Inpainting (`inpaint-hq`) | 5-7 GB | 8 GB host RAM (~6 GB free) |
| **All bundles** | **~30 GB installed** | **4 GB (8 GB with `inpaint-hq`)** |

Fast OCR is built into the image through Tesseract, adds about 25 MiB, and does not require the optional OCR pack or its 4 GiB memory requirement. Fast supports `auto`, `en`, `de`, `es`, `fr`, `zh`, and `ja`, but not Korean (`ko`) or Arabic (`ar`). Both use `balanced` or `best` and therefore require the accurate pack. The accurate pack is available in the official Linux amd64 and arm64 containers and runs ONNX Runtime on CPU. NVIDIA hosts use that same CPU OCR runtime, so OCR does not depend on the CUDA version or GPU architecture. The accurate runtime requires at least 4 GiB of effective memory: the configured container cgroup limit, otherwise host memory. SnapOtter rejects systems below that signed compatibility minimum before downloading the pack. Accurate-pack installation is also rejected on bare-metal/prebuilt archives whose libc and Python ABI cannot be guaranteed. On those unsupported hosts, Korean and Arabic OCR return an explicit incompatibility error and never silently fall back to Fast. An explicit Fast request for Korean returns `FEATURE_INCOMPATIBLE` with the `fast-korean-unsupported` reason before the job is queued.

Replicas that share the same `DATA_DIR` must use the same CPU architecture; pin multi-replica deployments with node affinity. Mixed amd64/arm64 replicas need separate data volumes and independent SnapOtter deployments.

The accurate runtime keeps one active generation and purges its download cache after activation. For this release, a first install temporarily needs roughly 620-720 MiB for the archive plus staging, and an upgrade can peak near 1.2 GiB while the old generation remains active. The installer computes the exact requirement from the signed index and current generations before downloading or extracting, and fails early if the data volume is too small.

```yaml
deploy:
  resources:
    limits:
      cpus: '4'
      memory: 4G
```

### Full (AI tools on NVIDIA CUDA) {#full-ai-tools-on-nvidia-cuda}

| Resource | Requirement |
|---|---|
| CPU | 6-8 cores (video prep + concurrency run on CPU even with GPU AI) |
| RAM | 8 GB |
| GPU | NVIDIA with 8+ GB VRAM (12 GB recommended) |
| Disk | ~35 GB total |

An NVIDIA GPU (CUDA) dramatically speeds up the heavy AI models. Measured on an RTX 4070 vs a modern CPU:

| AI Tool | Speedup with GPU | Notes |
|---|---|---|
| AI upscale (RealESRGAN 2×) | **~47×** | The biggest win: under a second vs ~33 s (minutes on large images) |
| Face enhancement (CodeFormer) | **~12×** | ~0.9 s vs ~11 s |
| Transcription (Whisper) | ~4.5× | |
| Background removal / replace / blur | ~4× | ~7 s on GPU vs ~29 s on CPU |
| Colorize | ~1.8× | |
| OCR, face detection, red-eye, noise-removal | ~1× | Already fast on CPU, a GPU doesn't help |
| Photo restoration | none | CPU-bound even on a GPU (0% GPU utilisation); a fast CPU matters more than a GPU here |

The tools worth a GPU are **upscale, face enhancement, transcription, and background removal**. Face detection, OCR, and red-eye are CPU-bound and already fast, so a GPU adds nothing.

Peak VRAM usage reaches 7.5 GB during upscale with face enhancement. A 6 GB NVIDIA GPU works for most AI tools individually but will fail on upscale. 8-12 GB VRAM handles everything.

Intel/AMD iGPU acceleration through VA-API, Quick Sync, or OpenCL is not supported for AI inference today. Mapping `/dev/dri` into the container does not enable AI GPU acceleration; SnapOtter will run AI tools on CPU unless NVIDIA CUDA is available.

```yaml
deploy:
  resources:
    limits:
      cpus: '4'
      memory: 8G
    reservations:
      devices:
        - driver: nvidia
          count: all
          capabilities: [gpu]
```

### Concurrent Users {#concurrent-users}

Parallel image-resize requests against the default 4-core-capped app container:

| Concurrent Requests | Avg Response Time | Errors |
|---|---|---|
| 1 | 0.4s | 0 |
| 5 | 1.2s | 0 |
| 10 | 2.1s | 0 |

Response time degrades sub-linearly with no errors as the worker pool saturates. Raising the app container's `cpus:` limit (or using a host with more cores) lifts the ceiling. Note that heavy jobs (video transcode, CPU AI) hold a worker for their full duration, so size CPU to your expected number of concurrent heavy jobs, not just request count.

### Supported Image Formats {#supported-image-formats}

SnapOtter supports **55+ input formats** and **14 output formats**, including RAW files from 20+ camera brands, professional formats (PSD, EPS, OpenEXR, HDR), modern codecs (JPEG XL, AVIF, HEIC, QOI), and scientific/gaming formats (FITS, DDS).

See the [complete format list](/guide/supported-formats) for details on every supported format, decoder used, and available quality controls.

### Known Limitations {#known-limitations}

- **Content-aware resize** crashes on large images (>5 MP) due to a limitation in the caire binary. Works fine with smaller images.
- **HEIF decode** takes 13-23 seconds. HEIC (Apple's variant) is much faster at 0.3-0.9 seconds.
- **Upscale** without a GPU shrinks an input that's over the CPU ceiling (4 MP by default, lower at high scale factors) before upscaling, and it runs much slower than on a GPU. [`MAX_CPU_UPSCALE_MP`](/guide/configuration#processing-limits) raises or removes that ceiling if the host has the RAM for it.
- **CodeFormer** face enhancement is significantly slower than GFPGAN (53s vs 2s on GPU). GFPGAN is recommended for most use cases.

### AI bundle installs with several replicas {#ai-bundle-installs-with-several-replicas}

Change AI bundles with only one replica running. Installing a bundle, importing one offline, or resetting the AI environment rewrites the shared Python environment in `/data/ai/venv`. An install waits for AI jobs on its own replica and every one of these restarts that replica's sidecar afterwards, but none of them can see AI jobs on the other replicas. Their sidecars keep torch and ONNX Runtime loaded from that directory while it's rewritten, and can crash mid-job. Scale the deployment down to one replica (or stop the others), make the change, then scale back up.

### AI bundles after an image upgrade {#ai-bundles-after-an-image-upgrade}

AI bundles live inside the Python environment at `/data/ai/venv`, which the container seeds from the image on first start. When an update changes the image's base Python packages, the `/opt/venv/.venv-version` stamp (a hash of the interpreter version and `pip freeze`) stops matching the copy on the volume. The next start rebuilds `/data/ai/venv` from the image, resets `/data/ai/installed.json`, and automatically queues your previously installed bundles to reinstall on startup. If bundles were installed, the container log prints `WARNING: Installed AI feature bundles were reset after base venv upgrade. They will be reinstalled automatically on startup.`, which is expected on those releases and not a failure. Models under `/data/ai/models` are kept, and only an update that moves the stamp triggers this, so most upgrades leave your bundles in place. Air-gapped deployments without HuggingFace access can re-import bundles from **Settings → AI Features**.

## Volumes {#volumes}

| Mount / Volume | Purpose | Required? |
|---|---|---|
| `/data` (app) | AI models, Python venv, user files | **Yes** - file loss without it |
| `/tmp/workspace` (app) | Temporary processing files and job output (auto-cleaned). Not stored under `/data`, so results are lost when the container is replaced unless this is mounted | Recommended |
| `SnapOtter-pgdata` (postgres) | PostgreSQL data directory (users, settings, pipelines, jobs) | **Yes** - data loss without it |
| `SnapOtter-redisdata` (redis) | Redis append-only file for durable job queues | Recommended |

If you persist AI state separately instead of mounting all of `/data`, mount `/data/ai` as a whole rather than mounting `/data/ai/venv` and its siblings individually.

### Keeping job output with `docker run` {#keeping-job-output}

Job results live under `/tmp/workspace`, which is container filesystem unless you mount it. With only `-v SnapOtter-data:/data`, your users, settings, and files persist, but results from earlier jobs are gone once the container is replaced, and their download links return 404. To keep them, mount the workspace as well:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data -v SnapOtter-workspace:/tmp/workspace snapotter/snapotter:latest
```

The Compose stacks already mount `SnapOtter-workspace`.

### Bind mounts vs. named volumes {#bind-mounts-vs-named-volumes}

**Named volumes** (recommended): Docker manages permissions automatically:
```yaml
volumes:
  - SnapOtter-data:/data
```

**Bind mounts**: you manage permissions. Set [`PUID`](/guide/configuration#env-puid)/[`PGID`](/guide/configuration#env-pgid) to match your host user:
```yaml
volumes:
  - ./SnapOtter-data:/data
environment:
  - PUID=1000    # Your host UID (run: id -u)
  - PGID=1000    # Your host GID (run: id -g)
```

### Storage permissions {#storage-permissions}

SnapOtter writes to two locations at runtime: `/data` (user files, logs, AI models and the Python venv) and `/tmp/workspace` (temporary processing scratch). Both must be writable by the user the container runs as. If either is not, the container **fails fast at startup** with a message naming the directory, the running UID/GID, and how to fix it, instead of booting "healthy" and then failing on the first upload with a cryptic error. The log directory (`LOG_DIR`, `/data/logs` in the image) is checked the same way, in every storage mode, since logs stay local even when files live in S3.

How permissions are handled depends on how the container is launched:

**Default (starts as root, drops to `snapotter`)**: the entrypoint starts as root, fixes ownership of the mounted volumes, then drops to the unprivileged `snapotter` user via `gosu`. Named volumes work with no configuration. For bind mounts, set `PUID`/`PGID` to your host user (above) so the files it writes are owned by you.

**Kubernetes / OpenShift (non-root via `runAsUser`)**: launched directly as a non-root user, the container cannot chown the volumes itself, so the orchestrator must make them writable. Set `fsGroup`:

```yaml
securityContext:
  runAsUser: 999
  runAsGroup: 999
  fsGroup: 999        # makes mounted volumes writable by the pod
```

The image's writable directories are group-owned by GID 0 and group-writable, so a pod running with an **arbitrary UID** plus the root supplementary group (the OpenShift default) can write with no `chown`.

**TrueNAS Scale (and other "foreign UID" setups)**: TrueNAS runs apps as a non-root user (often `568:568`) and mounts host datasets owned by a different user, so neither the entrypoint nor `fsGroup` makes them writable on its own. Choose one:

- **Run the app as root** (recommended): leave the app's user unset or set it to `0`, and let the default entrypoint fix permissions and drop to `snapotter`.
- **Run as UID `999`**: set the app's user/group to `999:999` (SnapOtter's built-in `snapotter` user) so it matches the image's ownership.
- **`chown` the host dataset** to the UID the container runs as, from the TrueNAS shell:

  ```bash
  # Use the UID from the startup error (or run `id` inside the container)
  chown -R 568:568 /mnt/<pool>/<dataset>
  ```

The startup error names the exact UID to use, so the quickest path is to start the app once, read the message, then `chown` (or adjust the user) accordingly.

### Podman and SELinux {#podman-selinux}

These steps were tested with rootless Podman 6.1 and podman-compose 1.6 on Fedora 45 with SELinux enforcing.

The Compose files in these docs run as they are with `podman compose up -d` (or `podman-compose up -d`). Write the image with its registry, `docker.io/snapotter/snapotter:latest`, so Podman doesn't have to resolve a short name.

**Named volumes** need no changes. Podman labels them for SELinux itself.

**Bind mounts** need `:Z` on each one. Without it, SELinux stops the container writing to the directory, and it restarts in a loop logging `mkdir: cannot create directory '/data/ai': Permission denied`. `:Z` relabels the directory for this container only. Use lowercase `:z` instead if another container has to share the same directory. Only point either at a directory made for SnapOtter, never your home directory or a system path, because Podman changes its SELinux label.

```yaml
services:
  snapotter:
    image: docker.io/snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - ./data:/data:Z
      - ./workspace:/tmp/workspace:Z
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin
    restart: unless-stopped
```

**File ownership.** Rootless Podman maps the container's users into your subordinate ID range, so files SnapOtter writes to a bind mount show up on the host owned by a high number such as `525286`, not by you. Setting `PUID`/`PGID` alone doesn't change that. You can still list or remove them through the same mapping:

```bash
podman unshare ls -l data
podman unshare rm -rf data
```

To have the files owned by your own user, map your UID into the container, keep the entrypoint starting as root so it can set up the volumes, and pass your IDs:

```yaml
    userns_mode: keep-id
    user: "0:0"
    environment:
      - PUID=1000    # your UID (run: id -u)
      - PGID=1000    # your GID (run: id -g)
```

If your UID isn't 1000 but your GID is, `PGID` isn't applied yet ([#5392](https://github.com/snapotter-hq/SnapOtter/issues/5392)).

## Environment Variables {#environment-variables}

| Variable | Default | Description |
|---|---|---|
| [`AUTH_ENABLED`](/guide/configuration#env-auth-enabled) | `true` | Enable/disable login requirement |
| [`DEFAULT_USERNAME`](/guide/configuration#env-default-username) | `admin` | Initial admin username |
| [`DEFAULT_PASSWORD`](/guide/configuration#env-default-password) | `admin` | Initial admin password (forced change on first login) |
| [`MAX_UPLOAD_SIZE_MB`](/guide/configuration#env-max-upload-size-mb) | `0` (unlimited) | Per-file upload limit in MB. The image ships `0`; a source build starts at 100 |
| [`MAX_BATCH_SIZE`](/guide/configuration#env-max-batch-size) | `0` (unlimited) | Max files per batch request. The image ships `0`; a source build starts at 100 |
| [`RATE_LIMIT_PER_MIN`](/guide/configuration#env-rate-limit-per-min) | `1000` | API requests per minute per IP (set 0 to disable) |
| [`MAX_USERS`](/guide/configuration#env-max-users) | `0` (unlimited) | Maximum user accounts |
| [`TRUST_PROXY`](/guide/configuration#env-trust-proxy) | `loopback,linklocal,uniquelocal` | Which peers may set the client IP through `X-Forwarded-For`. Private networks only by default |
| `PUID` | `999` | Run as this UID (for bind mount permissions). Needs a writable root filesystem; see the [security guide](/guide/security#why-read-only-is-not-set) |
| `PGID` | `999` | Run as this GID (for bind mount permissions). Needs a writable root filesystem; see the [security guide](/guide/security#why-read-only-is-not-set) |
| [`LOG_LEVEL`](/guide/configuration#env-log-level) | `info` | Log verbosity: fatal, error, warn, info, debug, trace |
| [`CONCURRENT_JOBS`](/guide/configuration#env-concurrent-jobs) | `0` (auto) | Max parallel AI processing jobs |
| [`SESSION_DURATION_HOURS`](/guide/configuration#env-session-duration-hours) | `168` | Login session lifetime (7 days) |
| [`CORS_ORIGIN`](/guide/configuration#env-cors-origin) | (empty) | Comma-separated allowed origins, or empty for same-origin |

### Outbound proxy and private CA {#outbound-proxy-and-private-ca}

The official container enables Node's environment-proxy support. If SnapOtter must reach the OCR runtime repository or other HTTPS services through a corporate proxy, set `HTTPS_PROXY` (and `HTTP_PROXY` when needed). Set `NO_PROXY` to a comma-separated list of hosts that must be reached directly, such as Postgres, Redis, and internal object storage.

If the proxy or an internal service is signed by a private certificate authority, mount the CA certificate read-only and point `NODE_EXTRA_CA_CERTS` to it. The file must exist when the Node process starts:

```yaml
services:
  app:
    environment:
      HTTPS_PROXY: http://proxy.example.internal:3128
      HTTP_PROXY: http://proxy.example.internal:3128
      NO_PROXY: postgres,redis,minio,localhost,127.0.0.1
      NODE_EXTRA_CA_CERTS: /etc/snapotter/custom-ca.pem
    volumes:
      - ./company-ca.pem:/etc/snapotter/custom-ca.pem:ro
```

Keep the proxy credentials outside the Compose file (for example in a protected `.env` file or secret). Do not disable TLS verification: the signed OCR index authenticates release metadata, while normal TLS validation still protects transport and every other outbound request.

If huggingface.co itself is blocked or throttled rather than needing a proxy, point AI downloads at a Hugging Face mirror with `HF_ENDPOINT` (for example `HF_ENDPOINT: https://hf-mirror.com`). See [Downloading through a mirror](/api/ai#downloading-through-a-mirror).

## Health Check {#health-check}

The container includes a built-in health check:

```bash
# Check container health status
docker inspect --format='{{.State.Health.Status}}' SnapOtter

# Manual health check
curl http://localhost:1349/api/v1/health
# {"status":"healthy","version":"x.y.z"}
```

## Reverse Proxy {#reverse-proxy}

`TRUST_PROXY` defaults to `loopback,linklocal,uniquelocal`, so SnapOtter believes `X-Forwarded-For` only from a peer on a private network. A reverse proxy on the same host, on a Docker network, or on your LAN is trusted out of the box, which means rate limiting, the login brute-force limiter, the audit log, and the enterprise IP allowlist all see the real client IP with no configuration.

Set `TRUST_PROXY=true` only when the proxy in front reaches SnapOtter from a **public** address, a cloud load balancer on a different network for instance. On a directly exposed instance that value makes `request.ip` attacker-controlled, because a caller who rotates the header gets a fresh rate-limit bucket per request.

Two things to know before you go measuring client IPs. Docker Desktop on macOS and Windows serves a published port through a userland proxy that rewrites every source address to the VM gateway `192.168.65.1`, so no value of `TRUST_PROXY` recovers the real client there; deploy on Linux for anything internet-facing. And on any platform, reaching a published port over `localhost` is observed as the bridge gateway rather than as your client, so a localhost test tells you nothing about how a real client is attributed. The full table of `TRUST_PROXY` values and the Docker Desktop caveat are in [SECURITY.md](https://github.com/snapotter-hq/SnapOtter/blob/main/SECURITY.md#client-ip-resolution-trust_proxy).

Two things matter for every proxy below: allow large request bodies (uploads), and do not buffer responses. A response-buffering proxy breaks SSE progress and, more visibly, makes a large file download "start but never finish", because the proxy holds the whole file before passing it on. SnapOtter sends `X-Accel-Buffering: no` on downloads so nginx streams them even if buffering is left on elsewhere, but proxies other than nginx need response buffering disabled explicitly (shown in each config below). If a download stalls partway, a buffering proxy in front is the first thing to check.

A note on HSTS: the API sends `Strict-Transport-Security` on every response itself, so a proxy that passes response headers through (all of the configs below do) needs no HSTS setup of its own. Only if your proxy is configured to strip or override upstream response headers do you need to preserve the header or re-add it at the edge.

### Nginx {#nginx}

```nginx
server {
    # Plain HTTP shown for brevity. Terminate TLS in your own `listen 443 ssl`
    # server block; the Strict-Transport-Security header the API sends passes
    # through with every proxied response, so no add_header is needed there.
    listen 80;
    server_name images.example.com;

    # Match MAX_UPLOAD_SIZE_MB (0 = nginx default 1M, so set high for unlimited)
    client_max_body_size 500M;

    location / {
        proxy_pass http://localhost:1349;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Stream responses instead of buffering: needed for SSE progress
        # (batch, AI, feature installs) and for large file downloads.
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

### Deploying under a subpath {#subpath}

To serve `https://example.com/snapotter`, set [`BASE_PATH=/snapotter`](/guide/configuration#env-base-path) in the
SnapOtter container environment and restart it. The official CPU and GPU Compose
files also accept `BASE_PATH` from your shell or Compose `.env` file. The same
image works at any path; no frontend rebuild is needed.

`BASE_PATH` accepts slash-separated segments containing letters, digits, `_`, or
`-`, including nested paths such as `/apps/snapotter`. A trailing slash is
optional. Leave it empty (the default), or set `/`, for a root deployment.

In your existing Nginx HTTPS server block, use:

```nginx
location = /snapotter {
    return 308 /snapotter/$is_args$args;
}
location /snapotter/ {
    proxy_pass http://localhost:1349;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 500M;
    proxy_buffering off;
    proxy_read_timeout 300s;
}
```

This example preserves the prefix. Proxies that strip `/snapotter` before
forwarding are supported too. Internal health checks can keep using
`/api/v1/health`. For OIDC or SAML, also set
[`EXTERNAL_URL=https://example.com/snapotter`](/guide/oidc#env-external-url) and update the identity provider's
callback URLs to include `/snapotter/api/auth/oidc/callback` or
`/snapotter/api/auth/saml/callback` respectively.

API scripts keep working unchanged: URLs in API responses, such as a tool's
`downloadUrl`, start with `/api/` whatever `BASE_PATH` is. Append them to your
instance's base URL (`https://example.com/snapotter` + `/api/v1/download/...`)
rather than resolving them against the domain root.

Open the UI through the prefixed URL (`https://example.com/snapotter`). A
browser that arrives without the prefix is sent there automatically; only API
requests are expected to reach the app unprefixed. If the logs say
`Requests arrive under /snapotter/ but BASE_PATH is empty`, your proxy is
forwarding a prefix that `BASE_PATH` does not declare: set `BASE_PATH` to it,
or strip the prefix at the proxy.

### Nginx Proxy Manager {#nginx-proxy-manager}

1. Add a new Proxy Host
2. Set Domain Name to your domain
3. Set Scheme to `http`, Forward Hostname to `SnapOtter` (or your container IP), Forward Port to `1349`
4. Enable WebSocket support
5. Under Advanced, add: `client_max_body_size 500M;` and `proxy_buffering off;`

The API's `Strict-Transport-Security` header passes through NPM as-is; the HSTS toggle on the SSL tab is optional on top of it.

### Traefik {#traefik}

```yaml
# Add these labels to the SnapOtter service in docker-compose.yml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.snapotter.rule=Host(`images.example.com`)"
  - "traefik.http.routers.snapotter.entrypoints=websecure"
  - "traefik.http.routers.snapotter.tls.certresolver=letsencrypt"
  - "traefik.http.services.snapotter.loadbalancer.server.port=1349"
  # Increase upload limit (default 2MB is too low)
  - "traefik.http.middlewares.snapotter-body.buffering.maxRequestBodyBytes=524288000"
  - "traefik.http.routers.snapotter.middlewares=snapotter-body"
```

Traefik forwards upstream response headers unchanged, so the API's `Strict-Transport-Security` header reaches browsers without a `headers` middleware. If you already run one that rewrites response headers, make sure it leaves that header intact.

### Caddy {#caddy}

```txt
images.example.com {
    reverse_proxy localhost:1349 {
        flush_interval -1
        transport http {
            read_timeout 300s
            write_timeout 300s
        }
    }
}
```

`flush_interval -1` disables response buffering, which is required for SSE progress events (batch processing, AI tools, feature installs) and for large file downloads to stream through instead of stalling. The extended timeouts allow large file uploads to complete without Caddy closing the connection early. Caddy also passes the API's `Strict-Transport-Security` header through untouched, so no `header` directive is needed for HSTS.

### Cloudflare Tunnels {#cloudflare-tunnels}

```bash
cloudflared tunnel --url http://localhost:1349
```

Note: Cloudflare has a 100 MB upload limit on free plans. Set `MAX_UPLOAD_SIZE_MB=100` to match.

The tunnel forwards the API's response headers, `Strict-Transport-Security` included, so no dashboard HSTS configuration is required (Cloudflare's own edge HSTS setting is optional on top).

## Troubleshooting {#troubleshooting}

### "Postgres not reachable: EAI_AGAIN" right after a failed first start {#eai-again-after-failed-first-start}

If the very first `docker compose up -d` fails partway (a port already in use is the usual reason), a plain `up -d` retry can start the app container without attaching it to the compose network. The app then crash-loops with:

```
Postgres not reachable: EAI_AGAIN
```

while `docker ps` shows postgres healthy. The error is real but points at the wrong container: without the network, DNS for the `postgres` hostname cannot resolve at all, and the restart policy replays the same failure forever.

Fix whatever broke the first start (usually: free the port), then force the app container to be recreated so it reattaches to the network:

```bash
docker compose up -d --force-recreate SnapOtter
```

### Windows: reachable from other devices, not from the PC itself {#windows-wsl2-loopback}

With Docker running inside WSL2 (the usual Windows setup), the stack can be reachable from every other machine on your network while `http://localhost:1349` times out on the Windows host itself, even with WSL's mirrored networking mode enabled. The port never shows up in Windows `netstat`, and nothing is wrong with the containers.

Open the app from another device, or from inside the distro using its own address (`hostname -I` in the WSL shell). If localhost forwarding happens to work on your WSL version, treat it as a bonus rather than something to depend on.

## CI/CD {#ci-cd}

The GitHub repository has three workflows:

- **ci.yml** - Runs automatically on every push and PR. Lints, typechecks, tests, builds, and validates the Docker image (without pushing).
- **release.yml** - Triggered manually via `workflow_dispatch`. Runs semantic-release to create a version tag and GitHub release, then builds a multi-arch Docker image (amd64 + arm64) and pushes to Docker Hub (`snapotter/snapotter`) and GitHub Container Registry (`ghcr.io/snapotter-hq/snapotter`).
- **deploy-docs.yml** - Builds this documentation site and deploys it to Cloudflare Pages on push to `main`.

To create a release, go to **Actions > Release > Run workflow** in the GitHub UI, or run:

```bash
gh workflow run release.yml
```

Semantic-release determines the version from commit history. The `latest` Docker tag always points to the most recent release.

## Analytics {#analytics}

SnapOtter includes anonymous product analytics (tool usage patterns, error reports) to help catch bugs and improve features. It is on by default, and an admin can turn it off in Settings. Your files, file names, and personal data are never part of this. SnapOtter works normally with analytics disabled.

### Disabling analytics {#disabling-analytics}

The runtime opt-out is a one-click admin toggle. Open Settings > System > Privacy and turn off Anonymous Product Analytics. It stops immediately for the whole instance, no rebuild required.

To start a new instance with analytics already off, set [`SNAPOTTER_ANALYTICS_DEFAULT=off`](/guide/configuration#env-snapotter-analytics-default) on the app service before its first boot. It only sets the starting value, so an admin can still turn analytics on later.

For an image that can never emit analytics, set the build-time hard-off by cloning the repository and rebuilding:

```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker/docker-compose.yml build --build-arg SNAPOTTER_ANALYTICS=off
docker compose -f docker/docker-compose.yml up -d
```

Or add the build arg to your existing `docker-compose.yml`:

```yaml
services:
  snapotter:
    build:
      context: .
      dockerfile: docker/Dockerfile
      args:
        SNAPOTTER_ANALYTICS: "off"
```
