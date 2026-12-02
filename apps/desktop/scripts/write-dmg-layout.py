#!/usr/bin/env python3
"""Writes the Finder layout (.DS_Store) into a mounted, writable SnapOtter dmg.

Tauri lays the window out by driving Finder over AppleScript and skips that
under CI=true, so a CI dmg has the backdrop file but no positioned icons. This
writes the same .DS_Store with no Finder and no Automation grant. The numbers
come from tauri.macos.conf.json so there is one place to change them.

  write-dmg-layout.py <mount point> <app name, e.g. SnapOtter.app>

An existing .DS_Store is left alone (a local build that Finder laid out).
Needs ds_store and mac_alias (dmg-layout-requirements.txt).
"""
import json
import os
import sys

from ds_store import DSStore
from mac_alias import Alias

ICON_SIZE = 128.0
TEXT_SIZE = 12.0
WINDOW_ORIGIN = (200, 120)


def backdrop_alias(path: str) -> bytes:
    """Finder finds the backdrop through an alias to the file on the volume.

    The release script mounts at a temp mount point, and Alias.for_file would
    bake that path (and the folders leading to it) into the alias, which Finder
    then fails to resolve. Rewrite the paths as if the volume were mounted at
    /Volumes/<name>, which is where a user's Mac mounts it.
    """
    alias = Alias.for_file(path)
    vol = alias.volume.name
    vol = vol.decode() if isinstance(vol, bytes) else vol
    folder = os.path.basename(os.path.dirname(path))
    name = os.path.basename(path)
    alias.volume.posix_path = f"/Volumes/{vol}"
    alias.target.folder_name = folder
    alias.target.cnid_path = [alias.target.folder_cnid]
    alias.target.carbon_path = f"{vol}:{folder}:\x00{name}".encode()
    alias.target.posix_path = f"/{folder}/{name}"
    return alias.to_bytes()


def main() -> None:
    mount, app_name = sys.argv[1], sys.argv[2]
    ds_store_path = os.path.join(mount, ".DS_Store")
    if os.path.exists(ds_store_path):
        print("write-dmg-layout: .DS_Store already present, keeping it")
        return

    conf_path = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "src-tauri", "tauri.macos.conf.json"
    )
    with open(conf_path) as f:
        dmg = json.load(f)["bundle"]["macOS"]["dmg"]
    width, height = dmg["windowSize"]["width"], dmg["windowSize"]["height"]
    app_pos, apps_pos = dmg["appPosition"], dmg["applicationFolderPosition"]

    background = os.path.join(mount, ".background", os.path.basename(dmg["background"]))
    if not os.path.isfile(background):
        sys.exit(f"write-dmg-layout: no backdrop at {background}")
    if not os.path.isdir(os.path.join(mount, app_name)):
        sys.exit(f"write-dmg-layout: no {app_name} in {mount}")

    alias = backdrop_alias(background)
    bounds = f"{{{{{WINDOW_ORIGIN[0]}, {WINDOW_ORIGIN[1]}}}, {{{width}, {height}}}}}"

    with DSStore.open(ds_store_path, "w+") as d:
        d["."]["vSrn"] = ("long", 1)
        d["."]["bwsp"] = {
            "WindowBounds": bounds,
            "ShowStatusBar": False,
            "ShowToolbar": False,
            "ShowPathbar": False,
            "ShowTabView": False,
            "ShowSidebar": False,
            "ContainerShowSidebar": False,
            "PreviewPaneVisibility": False,
            "SidebarWidth": 0,
        }
        d["."]["icvp"] = {
            "viewOptionsVersion": 1,
            "backgroundType": 2,
            "backgroundImageAlias": alias,
            "backgroundColorRed": 1.0,
            "backgroundColorGreen": 1.0,
            "backgroundColorBlue": 1.0,
            "gridOffsetX": 0.0,
            "gridOffsetY": 0.0,
            "gridSpacing": 100.0,
            "arrangeBy": "none",
            "showIconPreview": False,
            "showItemInfo": False,
            "labelOnBottom": True,
            "textSize": TEXT_SIZE,
            "iconSize": ICON_SIZE,
            "scrollPositionX": 0.0,
            "scrollPositionY": 0.0,
        }
        d["."]["icvl"] = ("type", b"icnv")
        d[app_name]["Iloc"] = (app_pos["x"], app_pos["y"])
        d["Applications"]["Iloc"] = (apps_pos["x"], apps_pos["y"])
    print(f"write-dmg-layout: wrote {ds_store_path}")


main()
