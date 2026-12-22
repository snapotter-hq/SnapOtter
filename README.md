<p align="center">
  <img src="branding/social-preview.png" width="800" alt="SnapOtter, the open-source file toolkit">
</p>

<p align="center">
  <a href="https://hub.docker.com/r/snapotter/snapotter"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fsnapotter-hq%2FSnapOtter%2Fimage-pulls%2Fimage-pulls.json" alt="Image pulls"></a>
  <a href="https://github.com/snapotter-hq/SnapOtter/stargazers"><img src="https://img.shields.io/github/stars/snapotter-hq/SnapOtter?style=social" alt="Stars"></a>
  <a href="https://github.com/snapotter-hq/SnapOtter/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-blue" alt="License"></a>
  <a href="https://discord.gg/hr3s7HPUsr"><img src="https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center">
  <strong>A free, privacy-friendly alternative to online file tools.</strong>
  <br />
  Compress PDFs, convert videos, remove backgrounds, transcribe audio and 200+ more tools, running on your own computer instead of someone else's website.
</p>

<p align="center">
  <a href="https://snapotter.com/download"><strong>Download for Windows</strong></a> &nbsp;&middot;&nbsp;
  <a href="https://snapotter.com/download"><strong>Download for macOS</strong></a> &nbsp;&middot;&nbsp;
  <a href="https://snapotter.com/download"><strong>Download for Linux</strong></a>
  <br />
  Or <a href="https://demo.snapotter.com">try it in your browser</a>, read the <a href="https://docs.snapotter.com/guide/getting-started">docs</a>, or <a href="https://discord.gg/hr3s7HPUsr">ask on Discord</a>.
</p>

![SnapOtter, the file toolkit](branding/dashboard.gif)

## Download

SnapOtter is free on every platform, with all 200+ tools included. No account, no usage limits.

| | Needs | Download |
|---|---|---|
| **Windows** | 64-bit Windows 11, or Windows 10 version 2004 or later, on an Intel or AMD PC. WSL 2 and hardware virtualization must be on; SnapOtter offers to install WSL for you. 8 GB of RAM. Windows on Arm isn't supported yet. | [Installer (.exe)](https://snapotter.com/download), about 2.7 GB on first launch |
| **macOS** | A Mac with Apple silicon (M1 or later), macOS 14 or later. Intel Macs aren't supported. | [Disk image (.dmg)](https://snapotter.com/download), about 0.9 GB on first launch |
| **Linux** | 64-bit Intel or AMD, tested on Ubuntu 24.04. | [.deb or AppImage](https://snapotter.com/download), about 2.7 GB on first launch |

**First launch.** The app is a small installer. The first time you open it, it downloads the SnapOtter engine (the sizes above), checks its signature and unpacks it. Leave about 11 GB free on a Mac and 15 GB on Windows or Linux. After that it starts in seconds and doesn't need the network.

**Updates.** SnapOtter checks for a new version shortly after it starts and then once a day. It asks before it downloads anything, then verifies the download, installs it and restarts. The `.deb` can't replace itself without root, so it opens the download page instead. You can switch the automatic check off in the SnapOtter menu.

Platform guides: [Windows](https://docs.snapotter.com/guide/desktop-windows), [macOS](https://docs.snapotter.com/guide/desktop-macos), [Linux](https://docs.snapotter.com/guide/desktop-linux).

## What you can do

200+ tools in five groups:

- **PDF:** merge, split, compress, protect, redact and sign documents, convert them to and from Word and images, and run OCR on scans.
- **Images:** resize, compress and convert photos (HEIC, RAW and WebP included), remove backgrounds, upscale and restore old photos, and edit layers in the built-in image editor.
- **Video:** convert, compress, trim and merge clips, turn them into GIFs, and generate subtitles.
- **Audio:** convert, trim and normalize tracks, clean up noise, and transcribe speech to text.
- **Files:** convert CSV, JSON and YAML, merge spreadsheets, convert fonts, and zip or unzip archives.

AI tools such as background removal and transcription run on your own machine. Their models are optional downloads you start the first time you use them. Run a tool on many files at once, or chain tools into pipelines you can reuse.

## Privacy

On the desktop app, your files are processed on your computer and are never sent to SnapOtter or anyone else. Once the engine and any AI models you want are downloaded, the tools work offline.

Anonymous usage stats and crash reports are on by default, with no file names or contents in them. You can switch them off in first-run setup or later in Settings. [What we collect](https://docs.snapotter.com/guide/telemetry) lists every event.

## Self-host with Docker

To give a team a shared SnapOtter in the browser, run the server edition (install [Docker Desktop](https://www.docker.com/products/docker-desktop/) first if you don't have Docker). Files go to the server you run, and nowhere else. One command starts it:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

Open [http://localhost:1349](http://localhost:1349) and log in with `admin` / `admin`. You'll be asked to change the password on first login. For the production Compose stack, GPU setup and configuration, see [Getting Started](https://docs.snapotter.com/guide/getting-started) and [Deployment](https://docs.snapotter.com/guide/deployment).

Every tool is also available over HTTP. The [REST API](https://docs.snapotter.com/api/rest) is documented with OpenAPI, and the same engine runs from your scripts.

For AI agents: [docs llms.txt](https://docs.snapotter.com/llms.txt) and the [repository index](https://github.com/snapotter-hq/SnapOtter/blob/main/llms.txt).

## For teams and enterprises

SSO (OIDC, SAML), SCIM, audit logs and per-tool permissions are available under a commercial license. Every tool stays free for everyone. See [snapotter.com/enterprise](https://snapotter.com/enterprise) for details.

## Development and contributing

SnapOtter is a pnpm monorepo: a React and Vite web app, a Fastify API, and a Tauri desktop shell. You need Node 22+, pnpm 9+, and Python 3.11+ for the AI tools.

```bash
pnpm install
pnpm dev
```

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first (code contributions [require a CLA](CONTRIBUTING.md#code-requires-cla)), and see the [translation guide](https://docs.snapotter.com/guide/translations) if you'd like to improve a language.

## Support

- [Discord](https://discord.gg/hr3s7HPUsr) for help and discussion
- [GitHub issues](https://github.com/snapotter-hq/SnapOtter/issues) for bugs, and [Discussions](https://github.com/snapotter-hq/SnapOtter/discussions) for ideas
- [Sponsor the project](https://github.com/sponsors/snapotter-hq) to keep SnapOtter free for everyone

SnapOtter is built and maintained independently with no venture capital or corporate backing. Sponsorships fund infrastructure, keep releases flowing, and ensure the project stays free and open for everyone.

If SnapOtter has replaced a paid subscription or two in your workflow, a small sponsorship helps keep it that way:

<a href="https://github.com/sponsors/snapotter-hq">
  <img src="branding/sponsor-banner.svg" width="100%" alt="Sponsor SnapOtter on GitHub">
</a>

<!-- sponsors -->
<p align="center">
  SnapOtter is free and open source, made possible by the people below.
</p>

<p align="center">
  <a href="https://github.com/kkwpsi"><img src="https://github.com/kkwpsi.png?size=72" width="72" height="72" alt="Karol"></a>
  <a href="https://github.com/highb"><img src="https://github.com/highb.png?size=72" width="72" height="72" alt="Brandon High"></a>
  <a href="https://github.com/CSP-Tom"><img src="https://github.com/CSP-Tom.png?size=72" width="72" height="72" alt="Tom"></a>
  <a href="https://github.com/dominic427"><img src="https://github.com/dominic427.png?size=72" width="72" height="72" alt="Dominic Lopez"></a>
</p>

<p align="center">
  <a href="https://github.com/kkwpsi">@kkwpsi</a> &nbsp;&middot;&nbsp; <a href="https://github.com/highb">@highb</a> &nbsp;&middot;&nbsp; <a href="https://github.com/CSP-Tom">@CSP-Tom</a> &nbsp;&middot;&nbsp; <a href="https://github.com/dominic427">@dominic427</a>
</p>
<!-- sponsors -->

<p align="center">
  <a href="https://github.com/snapotter-hq/SnapOtter/stargazers">
    <img src="https://raw.githubusercontent.com/snapotter-hq/SnapOtter/star-history/star-history.svg" width="760" alt="SnapOtter star history chart">
  </a>
</p>

## Security and license

SnapOtter is dual-licensed under the [AGPLv3](LICENSE) and a commercial license.

- **AGPLv3 (free):** You may use, modify, and distribute this software under the AGPLv3. If you run a modified version as a network service, you must make your source code available under the AGPLv3.
- **Commercial license (paid):** For use in proprietary software or SaaS products where AGPLv3 source-disclosure is not suitable, a commercial license is available. [Contact us](mailto:contact@snapotter.com) for pricing and terms.

See [LICENSING.md](LICENSING.md) for the open-core boundary between AGPLv3 and commercial code. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

SnapOtter is a trademark of Chocolate Wafers General Trading Pte. Ltd.
