#!/usr/bin/env bash
# Debug symbols for a build made with SNAPOTTER_DESKTOP_SYMBOLS=1, so a crash
# report's addresses can be turned into function names and lines. They go to
# apps/desktop/symbols/, never into an installer: the shipped binary is
# stripped, apart from the ID that pairs it with its symbols.
#   symbols.sh split <elf>         move an ELF binary's symbols out (Linux)
#   symbols.sh collect <binary>    copy the dSYM or PDB the build left behind
#   symbols.sh check <binary>      the shipped binary pairs with the symbols
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
out="$here/symbols"
usage="usage: symbols.sh split|collect|check <binary>"
cmd=${1:?$usage}
bin=${2:?$usage}

die() {
  echo "symbols: $1" >&2
  exit 1
}

elf_id() { readelf -n "$1" | sed -n 's/.*Build ID: //p' | head -n 1; }
macho_id() { dwarfdump --uuid "$1" | awk '{print $2}' | head -n 1; }

case "$cmd" in
  split)
    mkdir -p "$out"
    rm -f "$out/snapotter-desktop.debug"
    objcopy --only-keep-debug --compress-debug-sections=zlib "$bin" "$out/snapotter-desktop.debug"
    strip --strip-all "$bin"
    ;;
  collect)
    mkdir -p "$out"
    case "$bin" in
      *.exe)
        # rustc names the PDB after the crate, with underscores.
        pdb="$(dirname "$bin")/snapotter_desktop.pdb"
        [ -s "$pdb" ] || die "no PDB at $pdb"
        cp "$pdb" "$out/snapotter-desktop.pdb"
        ;;
      *)
        [ -d "$bin.dSYM" ] || die "no dSYM at $bin.dSYM"
        rm -rf "$out/snapotter-desktop.dSYM"
        cp -R "$bin.dSYM" "$out/snapotter-desktop.dSYM"
        ;;
    esac
    ;;
  check)
    case "$bin" in
      *.exe) node "$here/scripts/check-pdb.mjs" "$bin" "$out/snapotter-desktop.pdb" ;;
      *)
        if [ "$(uname -s)" = Darwin ]; then
          want=$(macho_id "$bin")
          have=$(macho_id "$out/snapotter-desktop.dSYM")
          lines=$(dwarfdump --debug-line "$out/snapotter-desktop.dSYM" | grep -c 'main.rs\|app.rs' || true)
        else
          want=$(elf_id "$bin")
          have=$(elf_id "$out/snapotter-desktop.debug")
          lines=$(readelf --debug-dump=rawline "$out/snapotter-desktop.debug" 2> /dev/null | grep -c 'main.rs\|app.rs' || true)
        fi
        [ -n "$want" ] || die "$bin has no build ID"
        [ "$want" = "$have" ] || die "the symbols ($have) are for another build than $bin ($want)"
        [ "$lines" -gt 0 ] || die "the symbols have no line numbers for the shell"
        ;;
    esac
    echo "symbols: $bin pairs with $out"
    ;;
  *) die "$usage" ;;
esac
