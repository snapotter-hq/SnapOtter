# SnapOtter for Mac {#snapotter-for-mac}

SnapOtter's desktop app runs the same tools as the Docker image on your own Mac, with no Docker. It runs SnapOtter inside a small Linux virtual machine that Apple's Virtualization framework provides, and only the SnapOtter window can talk to it. It's built for Apple silicon (M1 or later) and needs macOS 14 or later. It's tested on macOS 26. Intel Macs aren't supported.

## Install {#install}

1. Open `SnapOtter-<version>.dmg` and drag SnapOtter to Applications.
2. Open SnapOtter. The first launch downloads the runtime, checks its signature and checksum, and unpacks it. On our test Macs that unpacking took 24 seconds on an M2 Max and 39 seconds on an M4 MacBook Air, after the download. Have several GB of free disk space.

The setup screen has a **Share anonymous usage and crash reports** checkbox. It sends no file names, file contents or personal details, and you can change it later in Settings.

### Test builds and Gatekeeper {#gatekeeper}

Test builds are signed ad hoc, not with an Apple Developer ID, so macOS blocks the first launch with a message that it can't verify the app. Until builds are signed with a Developer ID, you approve each download yourself. Either of these works:

- In Finder, right-click SnapOtter in Applications and choose **Open**, then click **Open** in the dialog.
- Or run this once in Terminal:

  ```bash
  xattr -dr com.apple.quarantine /Applications/SnapOtter.app
  ```

## Startup and shutdown {#startup-and-shutdown}

After setup, SnapOtter is ready in about 6 to 7 seconds from a cold start on an M2 Max (11 seconds on the M4 Air), and about 5 to 6 seconds (8 seconds on the Air) once it has run recently. Quitting with Cmd+Q stops everything cleanly in about 3 seconds. Shutting down or restarting your Mac does the same.

If the power cuts out or you force a restart, you can lose the last few seconds of changes. Files you finished a while ago are safe.

## Memory and AI tools {#memory-and-ai}

SnapOtter gives its virtual machine half of your Mac's memory, at least 4.5 GB and at most 8 GB:

| Your Mac | SnapOtter's VM |
|---|---|
| 8 GB | 4.5 GB |
| 16 GB or more | 8 GB |

Memory the VM has used stays with it until you quit SnapOtter. On an 8 GB Mac, quit SnapOtter when you're done with it.

AI tools run on your Mac's processor. Apple doesn't give virtual machines access to the GPU, so they work but run slower than on a graphics card. Text recognition (OCR) at its best quality works at the 4.5 GB size, so it works on every supported Mac.

## Disk space {#disk-space}

Your files, settings and AI models live in one disk image, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder shows it as 256 GB, but it only takes the space SnapOtter has written. Use Get Info and look at "on disk". After the first start it's about 66 MiB, and installing the OCR models brings it to about 855 MiB. Deleting files in SnapOtter gives the space back to your Mac.

SnapOtter checks your Mac's free space, not the disk image's, because that's the number that runs out.

## Backups {#backups}

SnapOtter excludes its `vm/` folder from Time Machine, so your saved library isn't backed up. Download anything you want to keep, or copy it out another way.

## Network {#network}

The virtual machine can reach the internet, which it needs to download AI models. Nothing outside your Mac can reach SnapOtter.

## Updates {#updates}

SnapOtter checks `dl.snapotter.com` for a new version a minute after it starts and then once a day. The request carries no identifier, and it's separate from analytics: turn it off with **Check for Updates Automatically** in the SnapOtter menu, and use **Check for Updates…** whenever you like. When a new version is there, SnapOtter asks before it downloads anything. It checks the download's signature, replaces the app, and restarts. If something is still running, such as a job or an upload, it asks again before the restart.

## Where things live {#where-things-live}

| What | Where |
|---|---|
| The app | `/Applications/SnapOtter.app` |
| Runtime, your files, settings | `~/Library/Application Support/SnapOtter/` (the disk image is in its `vm/` folder) |
| Logs | `~/Library/Application Support/SnapOtter/logs/` |

## Troubleshooting {#troubleshooting}

- **"SnapOtter can't be opened"** on first launch: see [Test builds and Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: close the program using it and click **Try again**, or click **Use a different port**. A new port resets preferences the window keeps, such as theme, language, saved signatures and the editor's autosave.
- **Anything else**: the error card has **Copy diagnostics**, which leaves out your username and home folder, and **Repair runtime**, which downloads the runtime again and keeps your files.

## Uninstall {#uninstall}

1. Quit SnapOtter.
2. Drag SnapOtter from Applications to the Trash.
3. To delete your data too, remove `~/Library/Application Support/SnapOtter`. Dragging the app to the Trash alone leaves it in place.
