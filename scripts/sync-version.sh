#!/usr/bin/env bash
# Syncs the version from semantic-release to all workspace package.json files
# and the APP_VERSION constant in shared/constants.ts.
#
# Usage: ./scripts/sync-version.sh <version>
# Example: ./scripts/sync-version.sh 1.2.3

set -euo pipefail

VERSION="${1:?Usage: sync-version.sh <version>}"
if [[ ! "$VERSION" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$ ]]; then
  echo "Invalid semantic version: $VERSION" >&2
  exit 2
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# All workspace package.json files to sync
PACKAGES=(
  "apps/web/package.json"
  "apps/api/package.json"
  "apps/demo/package.json"
  "apps/desktop/package.json"
  "apps/docs/package.json"
  "apps/landing/package.json"
  "packages/shared/package.json"
  "packages/doc-engine/package.json"
  "packages/enterprise/package.json"
  "packages/image-engine/package.json"
  "packages/media-engine/package.json"
  "packages/ai/package.json"
  "packages/cli/package.json"
)

for pkg in "${PACKAGES[@]}"; do
  FILE="$ROOT/$pkg"
  if [ -f "$FILE" ]; then
    # Use node to update JSON cleanly (preserves formatting better than sed)
    node -e "
      const fs = require('fs');
      const path = '$FILE';
      const raw = fs.readFileSync(path, 'utf8');
      const json = JSON.parse(raw);
      json.version = '$VERSION';
      fs.writeFileSync(path, JSON.stringify(json, null, 2) + '\n');
    "
    echo "  Updated $pkg -> $VERSION"
  fi
done

# The desktop shell ships its own version: tauri.conf.json names the installers,
# and Cargo.toml plus its lockfile entry must agree with it. Only the [package]
# version line changes, never a dependency's.
TAURI_DIR="$ROOT/apps/desktop/src-tauri"
if [ -d "$TAURI_DIR" ]; then
  node -e "
    const fs = require('fs');
    const conf = '$TAURI_DIR/tauri.conf.json';
    const json = JSON.parse(fs.readFileSync(conf, 'utf8'));
    json.version = '$VERSION';
    fs.writeFileSync(conf, JSON.stringify(json, null, 2) + '\\n');
    const bump = (file, header) => {
      const lines = fs.readFileSync(file, 'utf8').split('\\n');
      let inScope = false;
      for (let i = 0; i < lines.length; i++) {
        if (header(lines[i])) inScope = true;
        else if (inScope && /^version = /.test(lines[i])) {
          lines[i] = 'version = \"$VERSION\"';
          break;
        }
      }
      fs.writeFileSync(file, lines.join('\\n'));
    };
    bump('$TAURI_DIR/Cargo.toml', (l) => l === '[package]');
    bump('$TAURI_DIR/Cargo.lock', (l) => l === 'name = \"snapotter-desktop\"');
  "
  echo "  Updated apps/desktop/src-tauri (tauri.conf.json, Cargo.toml, Cargo.lock) -> $VERSION"
fi

# Update APP_VERSION in shared constants
CONSTANTS="$ROOT/packages/shared/src/constants.ts"
if [ -f "$CONSTANTS" ]; then
  sed -i.bak "s/export const APP_VERSION = \".*\"/export const APP_VERSION = \"$VERSION\"/" "$CONSTANTS"
  rm -f "$CONSTANTS.bak"
  echo "  Updated APP_VERSION -> $VERSION"
fi

# Keep the release-specific commands in every published documentation locale
# aligned with the tag and immutable artifact names created by this release.
node "$ROOT/scripts/sync-published-docs-version.mjs" "$VERSION"

# Keep the Docker Hub overview banner and tag table aligned with the tagged
# release commit before tagging (dockerhub-description.yml syncs from the tag).
node "$ROOT/scripts/sync-dockerhub-version.mjs" "$VERSION"

# Archive optional custom notes under their immutable release version before the
# semantic-release git plugin commits and tags them. This makes a tag-only retry
# able to reconstruct the exact draft body and published docs changelog.
node "$ROOT/scripts/manage-release-notes.mjs" archive "$VERSION" --root "$ROOT" >/dev/null
if [ -f "$ROOT/.release-notes/v$VERSION.md" ]; then
  PREVIOUS_TAG="$(git -C "$ROOT" describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)"
  if [[ ! "$PREVIOUS_TAG" =~ ^v(.+)$ ]]; then
    echo "Cannot update the published changelog without a previous release tag" >&2
    exit 1
  fi
  node "$ROOT/scripts/manage-release-notes.mjs" sync-docs "$VERSION" "${PREVIOUS_TAG#v}" \
    --root "$ROOT" >/dev/null

  # sync-docs inserts the new English section into apps/docs/changelog.md only.
  # Every localized changelog now has a stale i18n_source_hash, which the docs
  # parity gate in CI would reject on the next docs PR. Stop here with the
  # handoff instead of letting semantic-release commit a stale tree (#5548).
  TSX="$ROOT/apps/api/node_modules/.bin/tsx"
  if [ ! -x "$TSX" ]; then
    echo "Cannot check the translated changelogs: $TSX is missing. Run pnpm install first." >&2
    exit 1
  fi
  if ! "$TSX" "$ROOT/scripts/i18n/check-release-changelog.mjs" --root "$ROOT/apps/docs"; then
    cat >&2 <<EOF

The release added v$VERSION to apps/docs/changelog.md but the localized
changelogs were not translated with it. Translate the new prose before the
release is tagged:

  pnpm i18n:translate --export --surface=docs
  # translate .i18n-batches/docs.<locale>.pending.json into
  # .i18n-batches/docs.<locale>.done.json, keeping every mask token
  pnpm i18n:translate --import --surface=docs
  pnpm i18n:check --surface=api,docs

Do not restamp the changelog hashes to silence the check. The new section is
English prose, and a restamp would record it as a finished translation.
EOF
    exit 1
  fi
fi

echo "All versions synced to $VERSION"
