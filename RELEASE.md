# Releasing SnapOtter

SnapOtter ships a multi-arch container image to Docker Hub (`snapotter/snapotter`) and GHCR (`ghcr.io/snapotter-hq/snapotter`). Releases are cut by hand, and every publish is gated. Nothing reaches Docker Hub, GHCR, or HuggingFace until a maintainer approves the run, and the public `latest` and version tags need a second approval after the scans.

## How the pipeline is wired

`.github/workflows/release.yml` runs on `workflow_dispatch` only. Nothing publishes when a PR merges to `main`. One dispatch runs these jobs:

1. `release`: semantic-release computes the next version from the Conventional Commits since the last tag, runs `scripts/sync-version.sh` (workspace versions, `APP_VERSION`, version-pinned docs references, `DOCKERHUB.md` banner and tag table, docs changelog), tags it, and creates a **draft** GitHub release with the committed notes.
2. `prebuilt` and `archive-security`: build the source archives (amd64, arm64), then verify, scan, and attest them before they are attached to the release.
3. `publish-approval`: **gated.** The first approval. Nothing from step 4 on runs until a maintainer approves it, so a rejection here publishes nothing to Docker Hub, GHCR, or HuggingFace.
4. `docker`: builds both arches and pushes them to Docker Hub + GHCR **by digest only**. These pushes are unnamed and are not pullable by any tag.
5. `scan` and `sbom`: Trivy scans the built image and fails the run on unignored CRITICAL/HIGH vulnerabilities; CycloneDX + SPDX SBOMs are attached to the release.
6. `ai-bundles`: builds, verifies, signs, and uploads the AI feature bundles to HuggingFace. It runs after `docker`, so after the first approval.
7. `manifest`: **gated.** The second approval. Creates the public `latest`, `X.Y.Z`, `X.Y`, and `X` image tags (no `v` prefix; the git tag and GitHub release are `vX.Y.Z`) on both registries. This is the moment the image becomes pullable by tag.
8. `image-provenance`, `release-subjects`, `aliases`: attest the immutable image manifest, bind the release commit to the published subjects, and advance the non-regressing aliases.
9. `publish-release`: flips the GitHub release from draft to public. This is also what triggers the Discord `#announcements` post (a GitHub webhook on `release` events).

`publish-approval` and `manifest` both target the `publish-images` GitHub Environment, which requires a maintainer to approve each of them before it proceeds. If Trivy fails at step 5, `manifest` never runs and no tags are published.

## One-time setup: `RELEASE_TOKEN`

Step 1 (`release`) pushes a version-bump commit and tag to `main`, which is protected. The default GitHub Actions token cannot push past the required status checks, so the workflow authenticates that push with `RELEASE_TOKEN`: a fine-grained PAT owned by an admin. Because `enforce_admins` is off on `main`, an admin identity bypasses the checks.

Create it once, and rotate it when it expires:

1. GitHub → **Settings → Developer settings → Fine-grained personal access tokens → Generate new token**.
2. Resource owner: `snapotter-hq`. Repository access: **Only select repositories → `snapotter-hq/SnapOtter`**.
3. Repository permissions: **Contents** read+write, **Issues** read+write, **Pull requests** read+write. semantic-release commits and tags (Contents) and comments on released issues/PRs (Issues, Pull requests). Metadata read is added automatically.
4. Expiration: your call, up to a year. Set a reminder to rotate before it lapses.
5. Store it as a repo secret:
   ```bash
   gh secret set RELEASE_TOKEN --repo snapotter-hq/SnapOtter
   ```
   Paste the token when prompted.

If `RELEASE_TOKEN` is missing, the workflow falls back to the default token, the push to `main` is rejected by branch protection, and the `release` job fails at the semantic-release step. So set the secret before cutting a release. A classic PAT with the `repo` scope also works and is simpler to configure, but it can reach every repo you have access to, so the fine-grained token is preferred.

## Cut a release

0. **Confirm the GPU runner is online.** The `ai-bundles` job signs the OCR runtime index only after `verify-ocr-nvidia` passes, and that job needs the self-hosted box. The gated `manifest` job lists `ai-bundles` in its `needs`, so an offline runner means no public image tags at all. A queued self-hosted job waits up to 24 hours rather than failing, so check before you dispatch:

   ```bash
   gh api repos/snapotter-hq/SnapOtter/actions/runners --jq '
     [.runners[] | select(.status=="online")
      | {name, labels: [.labels[].name | ascii_downcase]}
      | select(.labels | (index("self-hosted") and index("linux")
                          and index("x64") and index("snapotter-nvidia")))
      | .name] as $ok
     | if ($ok|length)>0 then "ready: \($ok|join(", "))"
       else "NO ONLINE snapotter-nvidia RUNNER, do not dispatch" end'
   ```

   This has to be run by a maintainer, not by the workflow: listing self-hosted runners requires Administration:read, which is not an available `GITHUB_TOKEN` permission. If it reports no runner, start the service on the GPU box (`systemctl --user start github-runner`) and re-check. The workflow's own `preflight-gpu-runner` job claims the same labels before anything expensive runs, so a missed check shows up as a run parked on the first job instead of a late, unexplained stall.

1. Make sure `main` is green and everything you want in the release is merged.

   Then run the strict AI matrices against the release commit. No CI lane installs AI bundles, so CI skips every AI tool in the generated matrices; this run is the only one that covers them. On an amd64 Linux box with a persistent `DATA_DIR` whose `ai/venv` holds the image's base Python packages:

   ```bash
   export REQUIRE_AI_FEATURES=1 DATA_DIR=/path/to/ai-data PYTHON_VENV_PATH=/path/to/ai-data/ai/venv
   AI_PROVISION=1 pnpm vitest run tests/integration/generated/ai-provision.test.ts
   pnpm vitest run tests/integration/generated/settings-matrix.test.ts \
     tests/integration/generated/format-matrix-generated-{1,2,3}.test.ts \
     tests/integration/generated/format-matrix-multimodal.test.ts
   ```

   The first command installs any missing feature bundle through the admin install route (several GB on the first run). The optional Accurate OCR runtime installs only when the API is told it's the official container and trusts the release key, so also export `SNAPOTTER_OFFICIAL_CONTAINER=1` and the repo variables `OCR_RUNTIME_INDEX_KEY_ID` and `OCR_RUNTIME_INDEX_PUBLIC_KEY_PEM_B64` (a public key). In the second, a tool whose bundle is missing fails by name instead of skipping. Maintainers run both on the GPU box through the fleet tooling.
2. Optional: to override the auto-generated release notes, add a `.release-notes.md` on `main`. If present, it replaces the GitHub release body and seeds the docs changelog. The generated changelog section is English only, so a custom-notes release also needs the translation handoff in [Translate the docs changelog](#translate-the-docs-changelog). `sync-version.sh` stops the run when the localized changelogs are stale, so nothing is tagged until that handoff is done.

   If the release changes the image's base Python packages or interpreter version, the `/opt/venv/.venv-version` stamp moves, and the first start reseeds `/data/ai/venv` and resets installed AI bundles. Call that out in the release's Upgrade Notes so upgraders know to reinstall their bundles from Settings → AI Features, and point at the deployment guide's "AI bundles after an image upgrade" section (`apps/docs/guide/deployment.md`).

   Optional: to include release-specific highlights in the Docker Hub overview banner, stage `.dockerhub-banner.md` on `main` before dispatching `release.yml` with only the summary sentences (omit the `**SnapOtter X.Y is out.**` prefix and release-notes link). `scripts/sync-version.sh` rewrites the banner and tag table in `DOCKERHUB.md`, verifies the 25,000-byte Docker Hub overview limit, and removes `.dockerhub-banner.md` in the tagged release commit. When `.dockerhub-banner.md` is absent, `sync-version.sh` replaces the previous release's banner with a factual one-line banner pointing at `releases/tag/vX.Y.Z` so old highlights never carry forward.
3. Dispatch the workflow:
   ```bash
   gh workflow run release.yml --repo snapotter-hq/SnapOtter \
     -f expected_version=2.5.0
   ```
   `expected_version` is optional. When you pass it, the run first computes the version from the commits with a dry run and stops before any tag if they differ. Omit it to accept whatever Conventional Commits produces. A `!` before the colon (`feat!:`, `fix!:`) counts as a breaking change and bumps the major version.
   Or from the Actions tab: **Release → Run workflow**.
4. Watch the run. Once `release` finishes, the run pauses at `publish-approval` while `prebuilt` and `archive-security` carry on without intervention.

## Approve the publish

There are two approvals, both under **Review deployments** → `publish-images`.

### First approval: `publish-approval`

This releases the image build, the digest pushes, and the HuggingFace bundle upload. Before approving, check that `release` produced the version you expected and that the draft GitHub release looks right. To stop here, **Reject**: nothing reaches Docker Hub, GHCR, or HuggingFace.

### Second approval: `manifest`

When the run reaches `manifest` it pauses with a "Review deployments" prompt, and you get a GitHub notification.

Before approving, check:

- [ ] `release` produced the version you expected and the GitHub release looks right.
- [ ] `scan` (Trivy) passed. Review the report attached to the GitHub release if anything is unclear.
- [ ] The build checked out the right tag (the `docker` job uses `vX.Y.Z`).
- [ ] Optional: smoke-test the digest before it becomes `latest`. The digest is in the `docker` job log under "Build and push by digest":
      ```bash
      docker run --rm -p 1349:1349 ghcr.io/snapotter-hq/snapotter@sha256:<digest>
      ```

Then approve: open the run, click **Review deployments**, select `publish-images`, and **Approve and deploy**. The `manifest` job runs and the tags go live.

To abort, **Reject** the deployment instead. The version tag and the GitHub release still exist, so delete them by hand if you want to fully unwind. No image tags get published, though the untagged digests and that version's HuggingFace bundles already went out after the first approval.

## After the tags are live

- [ ] Confirm the tags resolve:
      ```bash
      docker pull snapotter/snapotter:latest
      docker pull ghcr.io/snapotter-hq/snapotter:X.Y.Z
      ```
- [ ] Provenance is attested by the `image-provenance` job; there is no separate attestation workflow. Spot-check it:
      ```bash
      gh attestation verify oci://ghcr.io/snapotter-hq/snapotter:X.Y.Z --repo snapotter-hq/SnapOtter
      ```
- [ ] A `[GitHub]` release post appears in Discord `#announcements` within about a minute of the release going public.
- [ ] If the release shipped custom notes, translate the new docs changelog section in every locale, as described in [Translate the docs changelog](#translate-the-docs-changelog).
- [ ] Confirm `dockerhub-description.yml` synced `DOCKERHUB.md` from `refs/tags/vX.Y.Z` once the release went public. `scripts/sync-version.sh` updates the banner and tag table in the release commit before tagging, so no post-release `DOCKERHUB.md` PR is needed; for out-of-band overview edits between releases, run `scripts/update-dockerhub-overview.sh` locally instead of expecting a push to `main` to sync Docker Hub.

## Release the desktop apps

The macOS, Windows and Linux apps have their own version, tag (`desktop-vX.Y.Z`) and workflows. Nothing in `release.yml` publishes them. They're served from the R2 bucket behind `dl.snapotter.com`.

1. **Set the version.** It has to be higher than every desktop version already published. A server release raises it for you; for a desktop-only release, merge a PR with `node scripts/desktop/set-version.mjs X.Y.Z`.
2. **Publish the engine, if it changed.** `apps/desktop/src-tauri/runtime-target.json` names the one the app installs. If that isn't live yet, run `desktop-runtime.yml` with `publish` on and approve it. The app's release stops before building until it is.
3. **Dispatch from `main`:**
   ```bash
   gh workflow run desktop-release.yml --repo snapotter-hq/SnapOtter \
     -f version=X.Y.Z -f upload=production
   ```
   The run rehearses the publish on a local bucket, then builds and signs every installer. Before it asks for anything, an older version has to update to them ([the update test](#the-update-test)).
4. **Approve staging** (Review deployments, `publish-images`). The files go to `dl.snapotter.com/staging/`, and the update test runs again on what staging serves. Production isn't offered for approval until that passes.
5. **Install from staging** on each OS and open a file in each. An installed app checks production for updates, so you can't press the update button against staging yourself. The staging update test does it with a test build.
6. **Approve production.** It ships the files staging serves, not a rebuild. `latest.json`, which is what offers the update, moves last. The tag is created afterwards.

If a publish job fails partway, use **Re-run failed jobs**. It carries on with the same files. **Re-run all jobs** builds different ones, and production refuses those for a version it has already seen. The files are kept for 14 days, or until you delete them; after that, start again with a higher version. While a run waits for approval, other desktop releases queue behind it.

This repo is public, so anyone signed in to GitHub can download a run's installers while its artifacts exist. A finished upload deletes them. A failed or rejected one keeps them for the re-run, so if you give up on it, delete them yourself:

```bash
RUN=<run id>
gh api --paginate "repos/snapotter-hq/SnapOtter/actions/runs/$RUN/artifacts" --jq '.artifacts[].id' |
  xargs -I{} gh api -X DELETE "repos/snapotter-hq/SnapOtter/actions/artifacts/{}"
```

A dry run (`upload=none`) keeps its installers for a day so testers can fetch them. The same command removes them sooner.

`desktop-live-check.yml` downloads and verifies everything once a day and opens an issue when something is wrong.

The `publish-images` environment needs these secrets: `DESKTOP_SIGNING_PRIVATE_KEY`, `DESKTOP_SIGNING_PRIVATE_KEY_PASSWORD`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `APT_GPG_PRIVATE_KEY` and `APT_GPG_PASSPHRASE`. Code signing secrets are in `desktop-signing`. Keep an offline copy of both private keys: installed apps and apt clients trust nothing else.

### Pull a bad desktop release

1. Cancel any `desktop-release.yml` run that is waiting for approval, because the pull waits for it.
2. Stop offering the release:
   ```bash
   gh workflow run desktop-pull.yml --repo snapotter-hq/SnapOtter \
     -f version=X.Y.Z -f target=production
   ```
   Approve it. The update feed, the download links and the apt index go back to the release before, or to nothing if there wasn't one. Caches can hold the old answer for up to five minutes.
3. Release a fix under a higher number. Everyone who already installed the bad version is still on it, since the updater never goes down, and the pulled number can't be used again. For a quick fix, revert the change instead of repairing it.

## Translate the docs changelog

Required whenever `.release-notes.md` supplied custom notes. `scripts/sync-version.sh` archives those notes and calls `manage-release-notes.mjs sync-docs`, which inserts the new section into `apps/docs/changelog.md` only. Each localized `apps/docs/<locale>/changelog.md` keeps its old `i18n_source_hash`, so `pnpm i18n:check --surface=docs` fails until the section is translated. These days the release run stops at `sync-version.sh` with the same instruction, but an older release may have landed stale, and this is still the step that clears it.

When `sync-version.sh` stops the release, run the handoff on that commit, commit the new English section together with the translated changelogs, and dispatch the release again. Until that commit lands, no tag is created. Run the docs translation handoff for the new prose:

```bash
pnpm i18n:translate --export --surface=docs
# Translate .i18n-batches/docs.<locale>.pending.json into
# .i18n-batches/docs.<locale>.done.json, keeping every mask token.
pnpm i18n:translate --import --surface=docs
pnpm i18n:check --surface=api,docs
```

The release is not finished until that check is clean and the translated changelogs are committed. Do not restamp the changelog hashes or re-run the version sync to silence it: the new section is English prose, and restamping would record untranslated English as a finished translation, which is worse than leaving it stale.

## The update test

`desktop-release.yml` won't publish desktop installers until an older version has updated to them. `desktop-update-test.yml` builds that older version, serves it the candidate from a feed on the runner, and lets the app's own updater do the rest. The code is in `apps/desktop/e2e/update-gate/`.

The older version is the one in the published `latest.json`, rebuilt from the commit recorded there. While nothing is published, or when you rebuild the same version, it is the current commit with a lower version number. It's a rebuild with test hooks, because the published installers accept no other feed or key. The candidate is the exact file that gets published.

| | Windows | macOS | AppImage | .deb |
|---|---|---|---|---|
| Updates, starts, right version, settings and files kept | yes | yes | yes | yes, through apt |
| The engine starts on the old data, and a file saved in the library is still there | no | no | yes | yes |
| Refuses a changed package, a foreign signature, an older version and a cut-off download | yes | yes | yes | yes |
| Refuses a package signed for another version | yes | yes | yes | apt has no such check |
| Killed halfway through the download, then works | yes | yes | yes | no |
| Platform signature checked after the update | yes | yes | none | none |

Hosted runners have no WSL2 on Windows and can't start a virtual machine on macOS, so the engine and library data there still need a manual check. The release build shares its session with nobody, so the test finds the saved file on disk and doesn't open the library page. Check that by hand too, along with the update card itself (the test presses its button through a hook), losing power during the install, and Windows 11 and older macOS versions.

The run ends with a table of what passed on each system. A check that didn't run, such as one on a Mac that never got a runner, counts as failed.

Pull requests that touch the desktop app run a short form in `desktop-build.yml`. It also swaps a working update in where a tampered one belongs, and fails unless the test notices.

To run one format by hand, on a machine without SnapOtter:

```bash
bash apps/desktop/e2e/update-gate/build-old.sh <checkout> 2.3.9 /tmp/old
node apps/desktop/e2e/update-gate/run.mjs --format appimage --old /tmp/old/old.AppImage \
  --old-version 2.3.9 --candidate <folder with the installers> --version 2.4.0
```

`--sabotage tampered=good` serves the wrong thing for one case and passes only if that case fails.

## Notes

- The `docker` job uploads layers by digest after the first approval and before the second. They are untagged, invisible on the registry tag lists, and exist so Trivy can scan the real image before you approve the tags. Registry garbage collection reclaims unreferenced digests over time. The HuggingFace bundles are also uploaded between the two approvals, so rejecting `manifest` leaves that version's bundles published.
- To change who can approve, edit **Settings → Environments → publish-images → Required reviewers**.
- AI feature bundles are built and published by the release's `ai-bundles` job, which calls the reusable `ai-bundles.yml` to build, verify, sign, and upload them to HuggingFace. The gated `manifest` job lists `ai-bundles` in its `needs`, so a version's public image tags go live only once that version's bundles are published. Publishing is idempotent: if the bundle release already exists it is verified, not re-uploaded.
- `ai-bundles.yml` also has an opt-in `verify-model-bundles` job (input `verify_model_bundles`, default false) that installs each published model bundle into the unpublished release image and runs its tool against a fixture, using `docker/verify-model-bundle-runtime.sh`. It is not wired into `release.yml` or the `publish` job yet. To make it a release gate, pass `verify_model_bundles: true` from `release.yml` and add `verify-model-bundles` to `publish`'s `needs`.
