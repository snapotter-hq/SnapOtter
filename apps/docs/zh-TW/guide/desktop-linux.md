---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 482d3655e3cc
i18n_hash_version: 2
---
# SnapOtter Linux 版 {#snapotter-for-linux}

SnapOtter 桌面應用程式在你自己的電腦上執行與 Docker 映像檔相同的工具，無需 Docker。它面向 64 位 Intel 和 AMD Linux 建置，並在 Ubuntu 24.04 上測試過。

## 安裝 {#install}

有三種安裝方式，它們是同一個應用程式。`.deb` 和 AppImage 都可以從[下載頁面](https://snapotter.com/download)取得，直接下載連結分別是 `https://dl.snapotter.com/latest/snapotter_amd64.deb` 和 `https://dl.snapotter.com/latest/SnapOtter.AppImage`。下面的範例裡帶有版本號，請使用你儲存的檔案名稱。

- **`.deb`（推薦）**，適用於 Ubuntu、Debian 及其衍生發行版：

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt 套件庫**，如果你希望由 `apt upgrade` 讓 SnapOtter 保持最新。它是選用的：安裝 `.deb` 並不會新增它。適用於 Ubuntu 24.04、Debian 12 及更高版本：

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

  這把金鑰只為這個套件庫擔保，因為 `Signed-By` 把它綁定在這一個來源上。若要停止使用該套件庫，請刪除 `/etc/apt/sources.list.d/snapotter.sources` 和 `/etc/apt/keyrings/snapotter.asc`。

- **AppImage**，適用於其他發行版。先賦予可執行權限，再執行：

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  如果提示 `No suitable fusermount binary found`，請安裝 FUSE 3（在 Ubuntu 上是 `sudo apt install fuse3`）。也可以用 `--appimage-extract-and-run` 執行，這樣每次啟動都會把約 270 MB 的內容解壓縮到 `/tmp`。

## 首次執行 {#first-run}

首次啟動會下載 SnapOtter 的執行階段（約 2.5 GB），驗證其簽章和檢查碼，並解壓縮到約 7.5 GB。請預留約 15 GB 的可用空間。之後的啟動只需幾秒鐘，也不需要網路。

應用程式會檢查新版本。你可以在 SnapOtter 選單中關閉它（參見[更新](#updates)）。

設定畫面上有一個 **Share anonymous usage and crash reports** 核取方塊。它不會傳送檔案名稱、檔案內容或個人資訊，之後你也可以在 Settings 中更改。

### 一次性授權（Ubuntu 24.04 及更高版本上的 AppImage） {#sandbox-permission}

SnapOtter 在沙箱中處理你的檔案（`bwrap`，來自 bubblewrap 專案）。Ubuntu 24.04 及更高版本限制了它所需的那類沙箱，因此需要有人授予權限。

- `.deb` 在 `/usr/lib/snapotter/bwrap` 內建一份 `bwrap`，並在 `/usr/share/snapotter/snapotter-bwrap.apparmor` 附帶 AppArmor 設定檔。在限制沙箱的系統（Ubuntu 24.04 及更新版本）上，套件會把設定檔複製到 `/etc/apparmor.d/snapotter-bwrap` 並替你載入。
- AppImage 自己無法在系統範圍內安裝檔案，所以會詢問一次。按一下 **Add the permission** 並輸入你的密碼。你也可以在終端機中執行同樣的操作：

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  它會使用 `pkexec` 把一份 `bwrap` 副本放到 `/usr/local/lib/snapotter/bwrap`，並在系統的 AppArmor 接受該設定檔時，把它安裝到 `/etc/apparmor.d/snapotter-bwrap-local`。該設定檔只指向這一個檔案，所以 `/usr/bin/bwrap` 仍保持原來的受限狀態。

在不限制沙箱的發行版上，這兩步都不需要。

## 開啟檔案 {#open-files}

對於工具支援的檔案類型，SnapOtter 會出現在檔案管理員的 **Open With** 選單中。以這種方式開啟支援的檔案，或在命令列中使用 `snapotter <file>` 或 `./SnapOtter-<version>.AppImage <file>` 傳入檔案，都會將執行中的視窗帶到前景，並把檔案載入對應的工具中。將檔案拖到 SnapOtter 視窗上會放入目前開啟工具的上傳區域。

## 驗證下載檔案 {#verify}

每個版本在安裝檔旁邊都有一個 `SHA256SUMS` 檔案，`.deb` 和 AppImage 還帶有 minisign 簽章。請使用[下載頁面](https://snapotter.com/download)上帶版本號的連結，因為檢查碼檔案列出的是帶版本號的檔案名稱（`snapotter_<version>_amd64.deb`，而不是 `latest/` 這個別名）。

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

要檢查檢查碼檔案本身，請安裝 [minisign](https://jedisct1.github.io/minisign/) 並執行：

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

公鑰是儲存庫中 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) 裡的 `current` 經 base64 解碼後的第二行。應用程式也用同一把金鑰來驗證它的執行階段和更新。你同樣可以用 `<file>.minisig` 以相同方式直接驗證 `.deb` 或 AppImage。

## 更新 {#updates}

SnapOtter 在啟動一分鐘後檢查 `dl.snapotter.com` 是否有新版本，之後每天檢查一次。該請求不帶任何識別碼，並且與分析相互獨立：在 SnapOtter 選單中用 **Check for Updates Automatically** 即可關閉，你也可以隨時使用 **Check for Updates…**。有新版本時，SnapOtter 會先詢問你，然後才下載任何內容。AppImage 會自行更新：SnapOtter 驗證下載檔案的簽章，替換 AppImage 檔案並重新啟動，如果仍有任務在執行，會在重新啟動前再次詢問。`.deb` 安裝沒有 root 權限就無法替換自身，所以 SnapOtter 會告訴你有新版本，並開啟下載頁面。

## 資料存放位置 {#where-things-live}

| 內容 | 位置 |
|---|---|
| 執行階段、你的檔案、設定 | `~/.local/share/snapotter/`（你的檔案和資料庫位於其 `data/` 資料夾中） |
| 日誌 | `~/.local/share/snapotter/logs/` |
| 從應用程式中下載的檔案 | 你的「下載」資料夾 |

如果設定了 `XDG_DATA_HOME`，則改用 `$XDG_DATA_HOME/snapotter/` 這個資料夾。

## 磁碟空間不足 {#low-disk}

SnapOtter 會留意你資料所在位置的可用空間。低於 5 GB 時會顯示警告。低於 2 GB 時，它會在寫入開始失敗之前停止執行階段，待你釋放空間並選擇 **Try again** 後再重新啟動。

## GPU {#gpu}

GPU 預設啟用。安裝了 NVIDIA 驅動後，SnapOtter 會自動把 GPU 交給 AI 工具使用，沒有驅動時則在 CPU 上執行。若要強制使用 CPU，請結束 SnapOtter，在 `~/.local/share/snapotter/shell.json` 中設定 `"gpu": "off"`，然後重新啟動。

## 沙箱能保護什麼，不能保護什麼 {#sandbox-limits}

- 只有 SnapOtter 自己的視窗可以使用該應用程式。它只監聽 `127.0.0.1`，會拒絕來自瀏覽器中網頁的請求，並且每次啟動都會產生新的工作階段金鑰。
- 執行階段在沙箱內是唯讀的，因此惡意檔案無法修改之後用來開啟其他檔案的程式。
- 它不能防範你以自己的使用者身分執行的其他程式。這些程式本來就能讀取你的檔案，也能讀取正在執行的應用程式的工作階段金鑰（來自 `/proc/<pid>/environ`）以及 `~/.local/share/snapotter/data/.embedded-db-secrets` 中的資料庫密碼。
- 沙箱中的處理序保留你的使用者所屬的組成員身分。這只會影響沙箱與主機共享的 `/sys` 和 `resolv.conf` 的唯讀檢視。

## 故障排除 {#troubleshooting}

- **"The sandbox permission is missing"**（`.deb`）：執行 `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`，或重新安裝套件。
- **"The permission couldn't be added"**（AppImage）：請重試，並確認 polkit 驗證代理程式正在執行。沒有它，`pkexec` 就無法向你詢問密碼。
- **"Port 1349 is in use"**：關閉佔用該連接埠的程式並按一下 **Try again**，或按一下 **Use a different port**。更換連接埠會重置視窗儲存的偏好設定，例如主題、語言、已儲存的簽名和編輯器的自動儲存。
- **其他問題**：錯誤卡片上有 **Copy diagnostics**（會去掉你的使用者名稱和主目錄）和 **Repair runtime**（會重新下載執行階段並保留你的檔案）。

## 解除安裝 {#uninstall}

若要直接在應用程式中刪除執行階段、你的檔案和設定，請從 SnapOtter 選單選擇 **移除 SnapOtter 資料…**。它會要求確認、停止 SnapOtter、刪除其資料和視窗儲存，然後重新開啟設定畫面。

透過下列任一種方式移除應用程式後，你的檔案仍會留在 `~/.local/share/snapotter/` 中。如果不想保留，請刪除該資料夾。

- **`.deb`**：套件名為 `snapotter`（下載的檔案是 `snapotter_<version>_amd64.deb`）。執行：

  ```bash
  sudo apt remove snapotter
  ```

  這會移除應用程式、它內建的 `bwrap` 副本和它的 AppArmor 設定檔。
- **AppImage**：用 `--remove-sandbox-helper` 執行一次。它會詢問你的密碼，然後刪除 `/usr/local/lib/snapotter/bwrap` 和 `/etc/apparmor.d/snapotter-bwrap-local`。之後再刪除 AppImage 檔案。如果先刪除檔案，這兩個路徑會被遺留下來，因為沒有其他東西會移除它們。

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
