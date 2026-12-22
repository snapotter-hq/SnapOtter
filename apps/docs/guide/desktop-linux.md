# SnapOtter for Linux {#snapotter-for-linux}

SnapOtter's desktop app runs the same tools as the Docker image on your own computer, with no Docker. It's built for 64-bit Intel and AMD Linux and tested on Ubuntu 24.04.

## Install {#install}

There are three ways to install, and they're the same app. The `.deb` and the AppImage come from the [download page](https://snapotter.com/download), and the direct links are `https://dl.snapotter.com/latest/snapotter_amd64.deb` and `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Version numbers appear in the examples below; use the name of the file you saved.

- **`.deb` (recommended)** for Ubuntu, Debian and their relatives:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt repository** if you want `apt upgrade` to keep SnapOtter current. It's opt-in: installing the `.deb` doesn't add it. On Ubuntu 24.04, Debian 12 and later:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  The key only vouches for this repository, because `Signed-By` ties it to this one source. To stop using the repository, delete `/etc/apt/sources.list.d/snapotter.sources` and `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** for other distributions. Make it executable and run it:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  If it says `No suitable fusermount binary found`, install FUSE 3 (`sudo apt install fuse3` on Ubuntu). Or run it with `--appimage-extract-and-run`, which unpacks about 270 MB into `/tmp` every time you start it.

## First run {#first-run}

The first launch downloads SnapOtter's runtime (about 2.5 GB), checks its signature and checksum, and unpacks it to about 7.5 GB. Have about 15 GB free. Later launches take a few seconds and don't need the network.

The app checks for new versions. You can turn that off in the SnapOtter menu (see [Updates](#updates)).

The setup screen has a **Share anonymous usage and crash reports** checkbox. It sends no file names, file contents or personal details, and you can change it later in Settings.

### The one-time permission (AppImage on Ubuntu 24.04 and later) {#sandbox-permission}

SnapOtter processes your files inside a sandbox (`bwrap`, from the bubblewrap project). Ubuntu 24.04 and later restrict the kind of sandbox it needs, so something has to grant it.

- The `.deb` ships its own copy of `bwrap` at `/usr/lib/snapotter/bwrap` and an AppArmor profile at `/usr/share/snapotter/snapotter-bwrap.apparmor`. On systems that restrict the sandbox (Ubuntu 24.04 and later), the package copies the profile to `/etc/apparmor.d/snapotter-bwrap` and loads it for you.
- The AppImage can't install files system-wide by itself, so it asks once. Click **Add the permission** and enter your password. From a terminal you can do the same with:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  It uses `pkexec` to put a copy of `bwrap` at `/usr/local/lib/snapotter/bwrap`, and, when this system's AppArmor supports the profile, installs it at `/etc/apparmor.d/snapotter-bwrap-local`. The profile names that one file, so `/usr/bin/bwrap` stays as restricted as it was.

On distributions that don't restrict the sandbox, neither step is needed.

## Open files {#open-files}

SnapOtter appears in your file manager's **Open With** menu for the file types its tools accept. Opening a supported file that way, or passing it on the command line with `snapotter <file>` or `./SnapOtter-<version>.AppImage <file>`, brings the running window forward and loads the file into a matching tool. Dragging a file onto the SnapOtter window drops it into the open tool's upload area.

## Verify your download {#verify}

Each release has a `SHA256SUMS` file next to the installers, and the `.deb` and AppImage have minisign signatures. Use the versioned links from the [download page](https://snapotter.com/download), because the checksum file lists versioned file names (`snapotter_<version>_amd64.deb`, not the `latest/` alias).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

To check the checksum file itself, install [minisign](https://jedisct1.github.io/minisign/) and run:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

The public key is `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) in the repository. The app uses the same key to check its runtime and its updates. You can verify the `.deb` or AppImage directly the same way, using `<file>.minisig`.

## Updates {#updates}

SnapOtter checks `dl.snapotter.com` for a new version a minute after it starts and then once a day. The request carries no identifier, and it's separate from analytics: turn it off with **Check for Updates Automatically** in the SnapOtter menu, and use **Check for Updates…** whenever you like. When a new version is there, SnapOtter asks before it downloads anything. The AppImage updates itself: SnapOtter checks the download's signature, replaces the AppImage file, and restarts, asking again first if something is still running. With the `.deb`, SnapOtter checks the signature the same way, then your system asks for your password and `apt` installs the package. If that doesn't work on your system, SnapOtter keeps running and offers the download page instead.

## Where things live {#where-things-live}

| What | Where |
|---|---|
| Runtime, your files, settings | `~/.local/share/snapotter/` (your files and database are in its `data/` folder) |
| Logs | `~/.local/share/snapotter/logs/` |
| Files you download from the app | your Downloads folder |

If `XDG_DATA_HOME` is set, the folder is `$XDG_DATA_HOME/snapotter/` instead.

## Low disk space {#low-disk}

SnapOtter keeps an eye on free space where your data lives. Below 5 GB it shows a warning. Below 2 GB it stops the runtime before writes start failing, and starts it again once you've freed space and chosen **Try again**.

## GPU {#gpu}

GPU use is on by default. With an NVIDIA driver installed, SnapOtter hands the GPU to its AI tools automatically, and without one it runs them on the CPU. To force the CPU, quit SnapOtter, set `"gpu": "off"` in `~/.local/share/snapotter/shell.json`, and start it again.

## What the sandbox protects, and what it doesn't {#sandbox-limits}

- Only SnapOtter's own window can use the app. It listens on `127.0.0.1` only, refuses requests from web pages in your browser, and gets a new session key on every launch.
- The runtime is read-only inside the sandbox, so a hostile file can't change the programs that open later files.
- It doesn't protect against other programs you run as your own user. They can already read your files. They can also read the running app's session key (from `/proc/<pid>/environ`) and the database passwords in `~/.local/share/snapotter/data/.embedded-db-secrets`.
- The sandbox's processes keep your user's group memberships. That only matters for the read-only views of `/sys` and `resolv.conf` that the sandbox shares with the host.

## Troubleshooting {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): run `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`, or reinstall the package.
- **"The permission couldn't be added"** (AppImage): try again, and check that a polkit authentication agent is running. `pkexec` can't ask for your password without one.
- **"Port 1349 is in use"**: close the program using it and click **Try again**, or click **Use a different port**. A new port resets preferences the window keeps, such as theme, language, saved signatures and the editor's autosave.
- **Anything else**: the error card has **Copy diagnostics**, which leaves out your username and home folder, and **Repair runtime**, which downloads the runtime again and keeps your files.

## Uninstall {#uninstall}

To delete SnapOtter's runtime, your files and settings from inside the app, choose **Remove SnapOtter Data…** from the SnapOtter menu. It asks for confirmation, stops SnapOtter, removes its data and window storage, and opens the setup screen again.

Removing the app with either route below leaves your files in `~/.local/share/snapotter/`. Delete that folder if you don't want them.

- **`.deb`:** the package is named `snapotter`. Run:

  ```bash
  sudo apt remove snapotter
  ```

  This removes the app, its `bwrap` copy and its AppArmor profile.
- **AppImage:** run it once with `--remove-sandbox-helper`. It asks for your password, then deletes `/usr/local/lib/snapotter/bwrap` and `/etc/apparmor.d/snapotter-bwrap-local`. After that, delete the AppImage file. Deleting the file first leaves both of those behind, because nothing else removes them.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
