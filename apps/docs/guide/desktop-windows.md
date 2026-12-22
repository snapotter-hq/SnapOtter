# SnapOtter for Windows {#snapotter-for-windows}

SnapOtter's desktop app runs the same tools as the Docker image on your own PC, with no Docker. It runs SnapOtter inside WSL 2, the Windows Subsystem for Linux that comes with Windows, and only the SnapOtter window can talk to it. It's built for 64-bit Intel and AMD PCs and tested on Windows 10 22H2 (build 19045).

## Requirements {#requirements}

- Windows 11, or Windows 10 version 2004 (build 19041) or later, on an x64 PC. Windows on Arm isn't supported yet.
- WSL 2. If it isn't installed, SnapOtter offers to install it for you (see [First run](#first-run)).
- Hardware virtualization turned on (Intel VT-x or AMD-V). Most PCs have it on already.
- About 16 GB of free disk space for the first setup: a 2.7 GB download, the 8.4 GB it unpacks to, and 5 GB of room to work.
- 8 GB of RAM or more. Text recognition (OCR) and the AI tools need WSL to have at least 4.5 GB.

## Install {#install}

1. Download the installer from the [download page](https://snapotter.com/download) (direct link: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) and open it. It installs for your user only and doesn't ask for administrator rights.
2. Open SnapOtter from the Start menu.

### SmartScreen {#smartscreen}

The installer is signed with Azure Artifact Signing. Windows SmartScreen builds reputation per publisher and per file, so while a new release is young it may still say "Windows protected your PC" or "unrecognized app". If it does, right-click the installer, open **Properties**, and check on the **Digital Signatures** tab that the signature is valid and the signer is CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Then select **More info** and **Run anyway**. To be sure the file is the one we published, [verify the download](#verify) first.

### Verify your download {#verify}

Each release has a `SHA256SUMS` file next to the installers. The download page links the versioned installer, whose name matches the checksum file. In PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Compare the result with the line for that file in `SHA256SUMS`. The checksum file is also signed with [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); the public key is the second line of the base64-decoded `current` value in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) in the repository.

## First run {#first-run}

The first launch checks your PC, then downloads SnapOtter's runtime (about 2.7 GB), checks its signature and checksum, and unpacks it. On our test laptop (an Intel Core i7-8550U with 16 GB of RAM) the whole first run took about 4 minutes on a fast local network. Your download speed sets most of that.

The app checks for new versions. You can turn that off in the SnapOtter menu (see [Updates](#updates)).

The setup screen has a **Share anonymous usage and crash reports** checkbox. It sends no file names, file contents or personal details, and you can change it later in Settings.

If WSL isn't installed yet, SnapOtter shows an **Install WSL** card. Installing asks for administrator permission and then needs a restart. Choose **Restart now**, or **Later** to restart yourself. After you sign back in, SnapOtter opens again and carries on where it left off.

## Startup and shutdown {#startup-and-shutdown}

After setup, SnapOtter is ready in about 30 seconds on the test laptop. Closing the window stops everything cleanly in about 5 seconds.

## Open files {#open-files}

SnapOtter appears in Windows' **Open With** menu for the file types its tools accept. Opening a supported file that way brings the SnapOtter window forward and loads the file into a matching tool, including when SnapOtter is already running. Dragging a file onto the SnapOtter window drops it into the open tool's upload area.

## Memory and AI tools {#memory-and-ai}

WSL has one memory limit, shared by all your Linux distributions and Docker Desktop. It's set in `%USERPROFILE%\.wslconfig`, and by default it's half of your RAM. If WSL has less than 4.5 GB, SnapOtter shows a card that says OCR and the AI tools won't run. You can:

- **Let WSL use more memory.** SnapOtter changes `.wslconfig` only if you tick the box that says you understand it restarts WSL. That restart briefly stops your other Linux distributions and Docker Desktop. SnapOtter saves a backup of the file next to it first (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Everything else works.

To change it yourself, set `memory=` under `[wsl2]` in `%USERPROFILE%\.wslconfig`, then run `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

OCR worked on the 16 GB test laptop, where WSL could use 12 GB.

## What you'll see in Windows {#what-youll-see}

- A Linux distribution called **SnapOtter** appears in Windows Terminal's profile list and under **Linux** in File Explorer. It holds the SnapOtter runtime and your files. Leave it in place: removing it deletes your SnapOtter library.
- SnapOtter only ever touches its own distribution. It doesn't start, stop or change your other distributions, except for the WSL restart you agree to on the memory card.
- The distribution can't reach your C: drive or start Windows programs. SnapOtter turns both off for it.

## Disk space {#disk-space}

The SnapOtter distribution keeps everything on one virtual disk, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, which grows as you use SnapOtter. SnapOtter marks that disk sparse, so Windows gets space back when files inside it are deleted. WSL only allows that while the disk isn't in use, so if another distribution or Docker Desktop keeps WSL running, it happens the first time WSL is otherwise idle. WSL calls sparse disks experimental.

## Updates {#updates}

SnapOtter checks `dl.snapotter.com` for a new version a minute after it starts and then once a day. The request carries no identifier, and it's separate from analytics: turn it off with **Check for Updates Automatically** in the SnapOtter menu, and use **Check for Updates…** whenever you like. When a new version is there, SnapOtter asks before it downloads anything. It checks the download's signature, runs the installer, and SnapOtter starts again when it's done. If something is still running, such as a job or an upload, it asks again first. Your library stays in the SnapOtter distribution.

## Low disk space {#low-disk}

SnapOtter checks free space on the drive that holds its data. Below 5 GB it shows a warning. Below 2 GB it stops the runtime before writes start failing, and starts it again once you've freed space and chosen **Try again**.

## Where things live {#where-things-live}

| What | Where |
|---|---|
| The app, logs and settings | `%LOCALAPPDATA%\SnapOtter\` |
| Runtime and your files | the WSL disk in `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Files you download from the app | your Downloads folder |

## What it protects, and what it doesn't {#security-limits}

- Only SnapOtter's own window can use the app. It listens on `127.0.0.1` only, refuses requests from web pages in your browser, and gets a new session key on every launch.
- Other Windows user accounts on the PC can't use it without that key, and WSL distributions belong to the user who created them.
- It doesn't protect against other programs you run as your own user. They can already read your files, and they can open the SnapOtter distribution with `wsl -d SnapOtter`, which gives them the runtime, your library, the running app's session key and the database passwords.

## Troubleshooting {#troubleshooting}

- **"Windows protected your PC"** when you open the installer: see [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter needs Windows 10 version 2004 (build 19041) or later. Install the latest Windows updates, then open SnapOtter again.
- **"SnapOtter doesn't run on Windows on Arm yet"**: the app needs an x64 PC. You can still run SnapOtter with [Docker](/guide/getting-started) on another computer.
- **"Turn on virtualization to run SnapOtter"**: restart into your PC's firmware settings (often F2, F10, Del or Esc right after power on), turn on Intel Virtualization Technology (VT-x), AMD-V or SVM Mode, then open SnapOtter again. If it's already on, open "Turn Windows features on or off" and check Virtual Machine Platform.
- **"WSL still isn't ready"** after the restart: open PowerShell as administrator, run `wsl --install --no-distribution`, restart if Windows asks you to, then open SnapOtter again.
- **"WSL localhost forwarding is off"**: your `%USERPROFILE%\.wslconfig` has `localhostForwarding=false`, so the window can't reach SnapOtter inside WSL. Change it to the lines below, run `wsl --shutdown`, then choose **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: see [Memory and AI tools](#memory-and-ai).
- **"Port 1349 is in use"**: close the program using it and click **Try again**, or click **Use a different port**. A new port resets preferences the window keeps, such as theme, language, saved signatures and the editor's autosave.
- **Anything else**: the error card has **Copy diagnostics**, which leaves out your username and home folder, and **Repair runtime**, which downloads the runtime again and keeps your files.

## Uninstall {#uninstall}

To remove SnapOtter's runtime, files and settings while the app is installed, choose **Remove SnapOtter Data…** from the SnapOtter menu. It asks for confirmation, stops SnapOtter, removes the SnapOtter distribution and its disk, and opens the setup screen again. Your other distributions aren't touched.

Open **Settings > Apps**, select **SnapOtter** and choose **Uninstall**. The uninstaller asks whether to delete the application data:

- Leave the box unticked to keep your library. The SnapOtter distribution and its disk stay, and reinstalling SnapOtter picks them up again.
- Tick it to remove everything, including the SnapOtter distribution and its disk. Your other distributions aren't touched.
