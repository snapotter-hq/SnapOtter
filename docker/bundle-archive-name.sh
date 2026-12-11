#!/usr/bin/env bash
# Shared archive naming for the legacy v2 feature bundles (#4315).
#
# feature-manifest.json publishes each bundle under one of two names, and
# build-bundle.sh plus the verifiers must agree on it, or someone renames the
# file by hand between build and upload. See docker/BUNDLES.md.
#
#   revision 1        <bundleId>-<arch>.tar.gz
#   revision N >= 2   <bundleId>-<arch>-rN.tar.gz
#
# Revision 1 is unsuffixed because those archives were published before the
# suffix existed and published objects never change name.

# bundle_archive_name <bundleId> <arch> [revision]
# Prints the archive filename. Exits 2 on a revision that is not a positive
# integer, so callers can fail before writing anything.
bundle_archive_name() {
  local bundle_id="${1:?bundle_archive_name needs a bundle id}"
  local arch="${2:?bundle_archive_name needs an arch}"
  local revision="${3:-1}"

  if [[ ! "${revision}" =~ ^[1-9][0-9]*$ ]]; then
    echo "ERROR: revision must be a positive integer, got '${revision}'" >&2
    return 2
  fi

  if ((revision == 1)); then
    printf '%s-%s.tar.gz\n' "${bundle_id}" "${arch}"
  else
    printf '%s-%s-r%s.tar.gz\n' "${bundle_id}" "${arch}" "${revision}"
  fi
}

# resolve_bundle_archive <bundlesDir> <bundleId> <arch> [revision]
# Prints the archive path to verify. With a revision, only that exact name
# matches. Without one, both naming forms are accepted, and more than one
# candidate fails rather than guessing which build is under test.
# Exits: 0 found, 1 none, 2 ambiguous or invalid revision.
resolve_bundle_archive() {
  local dir="${1%/}"
  local bundle_id="${2:?resolve_bundle_archive needs a bundle id}"
  local arch="${3:?resolve_bundle_archive needs an arch}"
  local revision="${4:-}"
  local name path base
  local candidates=()

  if [[ -n "${revision}" ]]; then
    name="$(bundle_archive_name "${bundle_id}" "${arch}" "${revision}")" || return 2
    path="${dir}/${name}"
    [[ -f "${path}" ]] || return 1
    printf '%s\n' "${path}"
    return 0
  fi

  path="${dir}/${bundle_id}-${arch}.tar.gz"
  [[ -f "${path}" ]] && candidates+=("${path}")
  for path in "${dir}/${bundle_id}-${arch}"-r*.tar.gz; do
    [[ -f "${path}" ]] || continue
    base="${path##*/}"
    # Ignore stray names such as -rx.tar.gz or -r3-backup.tar.gz.
    [[ "${base}" =~ -r[0-9]+\.tar\.gz$ ]] && candidates+=("${path}")
  done

  case "${#candidates[@]}" in
    0) return 1 ;;
    1) printf '%s\n' "${candidates[0]}" ;;
    *)
      echo "ERROR: more than one archive for ${bundle_id} (${arch}) in ${dir}:" >&2
      printf '  %s\n' "${candidates[@]}" >&2
      echo "Keep one archive per bundle and arch, or pass the revision explicitly." >&2
      return 2
      ;;
  esac
}
