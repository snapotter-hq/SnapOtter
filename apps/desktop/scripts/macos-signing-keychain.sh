#!/usr/bin/env bash
# A throwaway keychain holding the Developer ID Application certificate, for
# the release workflow's macOS job.
#   macos-signing-keychain.sh create <state dir>   prints the keychain path
#   macos-signing-keychain.sh delete <state dir>   deletes it, restores the search list
# create reads APPLE_CERTIFICATE (base64 .p12) and APPLE_CERTIFICATE_PASSWORD
# from the environment. Neither reaches a command line: openssl reads the
# password from the environment, and the key is re-wrapped with an empty
# password for `security import`. The keychain password is random and dies
# with the keychain.
#
# codesign also needs Apple's Developer ID G2 intermediate in the search list,
# or it reports "no identity found" even though the certificate imported.
# APPLE_SIGNING_IDENTITY, when set, must be in the keychain afterwards.
set -euo pipefail
cmd=${1:?usage: macos-signing-keychain.sh create|delete <state dir>}
state=${2:?usage: macos-signing-keychain.sh create|delete <state dir>}
keychain=$state/snapotter-signing.keychain-db
G2_URL=https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer
G2_SHA256=f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a

# One path per line, quotes stripped; macOS ships bash 3.2, so no mapfile.
search_list() { security list-keychains -d user | sed -e 's/^[[:space:]]*"//' -e 's/"$//'; }

delete() {
  if [ -f "$state/search-list.orig" ]; then
    list=()
    while IFS= read -r kc; do [ -n "$kc" ] && list+=("$kc"); done < "$state/search-list.orig"
    security list-keychains -d user -s "${list[@]}"
    rm -f "$state/search-list.orig"
  fi
  security delete-keychain "$keychain" 2> /dev/null || true
  rm -rf "$state/work"
  echo "signing keychain removed"
}

create() {
  : "${APPLE_CERTIFICATE:?set APPLE_CERTIFICATE (base64 .p12)}"
  : "${APPLE_CERTIFICATE_PASSWORD?set APPLE_CERTIFICATE_PASSWORD}"
  mkdir -p "$state"
  work=$state/work
  rm -rf "$work"
  mkdir -m 700 "$work"
  trap 'rm -rf "$work"' EXIT

  printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$work/in.p12"
  # Apple's exports use legacy PBE algorithms: OpenSSL 3 needs -legacy to read
  # them, and LibreSSL (macOS's /usr/bin/openssl) has no such flag.
  openssl pkcs12 -in "$work/in.p12" -passin env:APPLE_CERTIFICATE_PASSWORD -nodes -out "$work/id.pem" 2> /dev/null ||
    openssl pkcs12 -legacy -in "$work/in.p12" -passin env:APPLE_CERTIFICATE_PASSWORD -nodes -out "$work/id.pem"
  rm -f "$work/in.p12"
  # `security import` only reads a legacy-encrypted .p12, and only takes its
  # password as an argument, so re-wrap with legacy algorithms. The password
  # is a throwaway: an empty one makes the import fail with "MAC verification
  # failed" when OpenSSL 3 or later wrote the file.
  p12_pass=$(openssl rand -hex 16)
  openssl pkcs12 -export -in "$work/id.pem" -passout "pass:$p12_pass" -out "$work/id.p12" \
    -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 2> /dev/null ||
    openssl pkcs12 -export -legacy -in "$work/id.pem" -passout "pass:$p12_pass" -out "$work/id.p12"
  rm -f "$work/id.pem"

  curl -fsSL --retry 3 -o "$work/g2.cer" "$G2_URL"
  printf '%s  %s\n' "$G2_SHA256" "$work/g2.cer" | shasum -a 256 -c - > /dev/null

  kc_pass=$(openssl rand -hex 24)
  security delete-keychain "$keychain" 2> /dev/null || true
  security create-keychain -p "$kc_pass" "$keychain"
  security set-keychain-settings -lut 21600 "$keychain"
  security unlock-keychain -p "$kc_pass" "$keychain"
  security import "$work/id.p12" -k "$keychain" -P "$p12_pass" -T /usr/bin/codesign -T /usr/bin/security > /dev/null
  security import "$work/g2.cer" -k "$keychain" > /dev/null
  rm -f "$work/id.p12"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kc_pass" "$keychain" > /dev/null

  search_list > "$state/search-list.orig"
  list=("$keychain")
  while IFS= read -r kc; do [ -n "$kc" ] && list+=("$kc"); done < "$state/search-list.orig"
  security list-keychains -d user -s "${list[@]}"

  identities=$(security find-identity -v -p codesigning "$keychain")
  if [ -n "${APPLE_SIGNING_IDENTITY:-}" ]; then
    case $identities in *"\"$APPLE_SIGNING_IDENTITY\""*) ;; *)
      echo "the keychain has no valid identity \"$APPLE_SIGNING_IDENTITY\":" >&2
      echo "$identities" >&2
      exit 1
      ;;
    esac
  fi
  echo "$keychain"
}

case $cmd in
  create) create ;;
  delete) delete ;;
  *) echo "usage: macos-signing-keychain.sh create|delete <state dir>" >&2; exit 2 ;;
esac
