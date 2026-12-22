---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: ad4a2c7f81a4
i18n_hash_version: 2
---
# SnapOtter Windows 版 {#snapotter-for-windows}

SnapOtter 桌面應用程式在你自己的電腦上執行與 Docker 映像檔相同的工具，無需 Docker。它在 WSL 2（Windows 內建的 Windows Subsystem for Linux）中執行 SnapOtter，只有 SnapOtter 視窗可以與之通訊。它面向 64 位 Intel 和 AMD 電腦建置，並在 Windows 10 22H2（build 19045）上測試過。

## 系統需求 {#requirements}

- x64 電腦上的 Windows 11，或 Windows 10 version 2004（build 19041）及更高版本。暫不支援 Arm 版 Windows。
- WSL 2。如果尚未安裝，SnapOtter 會主動提出替你安裝（參見[首次執行](#first-run)）。
- 已開啟硬體虛擬化（Intel VT-x 或 AMD-V）。大多數電腦預設已開啟。
- 首次設定需要約 16 GB 的可用磁碟空間：2.7 GB 的下載、解壓縮後的 8.4 GB，以及 5 GB 的工作空間。
- 8 GB 或更多記憶體。文字辨識（OCR）和 AI 工具要求 WSL 至少有 4.5 GB。

## 安裝 {#install}

1. 從[下載頁面](https://snapotter.com/download)下載安裝程式（直接連結：`https://dl.snapotter.com/latest/SnapOtter-Setup.exe`）並開啟。它只為當前使用者安裝，不需要管理員權限。
2. 從「開始」功能表開啟 SnapOtter。

### SmartScreen {#smartscreen}

安裝程式使用 Azure Artifact Signing 簽章。Windows SmartScreen 按發行者和檔案分別累積信譽，所以新版本發行初期，它仍可能提示 "Windows protected your PC" 或 "unrecognized app"。如果出現這種情況，請以滑鼠右鍵按一下安裝程式，開啟 **Properties**，在 **Digital Signatures** 索引標籤中確認簽章有效且簽章者是 CHOCOLATE WAFERS GENERAL TRADING PTE. LTD.。然後依次選擇 **More info** 和 **Run anyway**。為確保該檔案就是我們發行的檔案，請先[驗證下載檔案](#verify)。

### 驗證下載檔案 {#verify}

每個版本在安裝檔旁邊都有一個 `SHA256SUMS` 檔案。下載頁面連結的是帶版本號的安裝程式，其名稱與檢查碼檔案一致。在 PowerShell 中執行：

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

把結果與 `SHA256SUMS` 中該檔案對應的那一行進行比較。檢查碼檔案同樣使用 [minisign](https://jedisct1.github.io/minisign/) 簽章（`SHA256SUMS.minisig`）；公鑰是儲存庫中 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) 裡的 `current` 經 base64 解碼後的第二行。

## 首次執行 {#first-run}

首次啟動會先檢查你的電腦，然後下載 SnapOtter 的執行階段（約 2.7 GB），驗證其簽章和檢查碼，並解壓縮。在我們的測試筆記型電腦（Intel Core i7-8550U，16 GB 記憶體）上，在高速區域網路下整個首次執行用了約 4 分鐘。其中大部分時間取決於你的下載速度。

應用程式會檢查新版本。你可以在 SnapOtter 選單中關閉它（參見[更新](#updates)）。

設定畫面上有一個 **Share anonymous usage and crash reports** 核取方塊。它不會傳送檔案名稱、檔案內容或個人資訊，之後你也可以在 Settings 中更改。

如果尚未安裝 WSL，SnapOtter 會顯示一張 **Install WSL** 卡片。安裝需要管理員權限，之後還需要重新啟動。選擇 **Restart now**，或選擇 **Later** 自行重新啟動。重新登入後，SnapOtter 會再次開啟，並從中斷的地方繼續。

## 啟動與關閉 {#startup-and-shutdown}

完成設定後，在測試筆記型電腦上約 30 秒即可就緒。關閉視窗會在約 5 秒內乾淨地停止所有處理序。

## 開啟檔案 {#open-files}

對於工具支援的檔案類型，SnapOtter 會出現在 Windows 的 **Open With** 選單中。以這種方式開啟支援的檔案會將 SnapOtter 視窗帶到前景，並把檔案載入對應的工具中，即使 SnapOtter 已經在執行。將檔案拖到 SnapOtter 視窗上會放入目前開啟工具的上傳區域。

## 記憶體與 AI 工具 {#memory-and-ai}

WSL 只有一個記憶體上限，由你所有的 Linux 發行版和 Docker Desktop 共用。它在 `%USERPROFILE%\.wslconfig` 中設定，預設是記憶體的一半。如果 WSL 的記憶體不足 4.5 GB，SnapOtter 會顯示一張卡片，說明 OCR 和 AI 工具將無法執行。你可以：

- **Let WSL use more memory**。只有當你勾選「我明白這會重新啟動 WSL」的核取方塊後，SnapOtter 才會修改 `.wslconfig`。該重新啟動會短暫停止你的其他 Linux 發行版和 Docker Desktop。SnapOtter 會先在該檔案旁邊儲存一份備份（`.wslconfig.snapotter-<time>.bak`）。
- **Continue without OCR and AI**。其他所有功能都能正常使用。

如果想自己修改，請在 `%USERPROFILE%\.wslconfig` 的 `[wsl2]` 下設定 `memory=`，然後執行 `wsl --shutdown`：

```ini
[wsl2]
memory=6GB
```

OCR 在 16 GB 的測試筆記型電腦上執行正常，當時 WSL 可以使用 12 GB。

## 你在 Windows 中會看到什麼 {#what-youll-see}

- 一個名為 **SnapOtter** 的 Linux 發行版會出現在 Windows Terminal 的設定檔列表中，以及檔案總管的 **Linux** 下。它儲存著 SnapOtter 執行階段和你的檔案。請保留它：刪除它會同時刪除你的 SnapOtter 檔案庫。
- SnapOtter 只會操作它自己的發行版。除了你在記憶體卡片上同意的那次 WSL 重新啟動之外，它不會啟動、停止或更改你的其他發行版。
- 該發行版無法存取你的 C: 盤，也不能啟動 Windows 程式。SnapOtter 為它關閉了這兩項。

## 磁碟空間 {#disk-space}

SnapOtter 發行版把所有內容儲存在一塊虛擬磁碟 `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx` 上，它會隨著你使用 SnapOtter 而增長。SnapOtter 把這塊磁碟標記為稀疏磁碟，因此刪除其中的檔案後，Windows 會收回相應空間。WSL 只允許在磁碟未被使用時這樣做，所以如果其他發行版或 Docker Desktop 一直讓 WSL 保持執行，這一操作會在 WSL 首次空閒時進行。WSL 將稀疏磁碟稱為實驗性功能。

## 更新 {#updates}

SnapOtter 在啟動一分鐘後檢查 `dl.snapotter.com` 是否有新版本，之後每天檢查一次。該請求不帶任何識別碼，並且與分析相互獨立：在 SnapOtter 選單中用 **Check for Updates Automatically** 即可關閉，你也可以隨時使用 **Check for Updates…**。有新版本時，SnapOtter 會先詢問你，然後才下載任何內容。它會驗證下載檔案的簽章並執行安裝程式，完成後 SnapOtter 會重新啟動。如果仍有任務或上傳在執行，會先再次詢問。你的檔案庫會保留在 SnapOtter 發行版中。

## 磁碟空間不足 {#low-disk}

SnapOtter 會檢查存放其資料的磁碟機上的可用空間。低於 5 GB 時會顯示警告。低於 2 GB 時，它會在寫入開始失敗之前停止執行階段，待你釋放空間並選擇 **Try again** 後再重新啟動。

## 資料存放位置 {#where-things-live}

| 內容 | 位置 |
|---|---|
| 應用程式、日誌和設定 | `%LOCALAPPDATA%\SnapOtter\` |
| 執行階段和你的檔案 | `%LOCALAPPDATA%\SnapOtter\wsl\` 中的 WSL 磁碟 |
| 從應用程式中下載的檔案 | 你的「下載」資料夾 |

## 它能保護什麼，不能保護什麼 {#security-limits}

- 只有 SnapOtter 自己的視窗可以使用該應用程式。它只監聽 `127.0.0.1`，會拒絕來自瀏覽器中網頁的請求，並且每次啟動都會產生新的工作階段金鑰。
- 電腦上的其他 Windows 使用者帳號沒有該金鑰就無法使用它，而且 WSL 發行版歸建立它的使用者所有。
- 它不能防範你以自己的使用者身分執行的其他程式。這些程式本來就能讀取你的檔案，還能用 `wsl -d SnapOtter` 開啟 SnapOtter 發行版，從而獲得執行階段、你的檔案庫、正在執行的應用程式的工作階段金鑰以及資料庫密碼。

## 故障排除 {#troubleshooting}

- 開啟安裝程式時出現 **"Windows protected your PC"**：參見 [SmartScreen](#smartscreen)。
- **"Update Windows to run SnapOtter"**：SnapOtter 需要 Windows 10 version 2004（build 19041）或更高版本。請安裝最新的 Windows 更新，然後重新開啟 SnapOtter。
- **"SnapOtter doesn't run on Windows on Arm yet"**：該應用程式需要 x64 電腦。你仍然可以在另一台電腦上透過 [Docker](/zh-TW/guide/getting-started) 執行 SnapOtter。
- **"Turn on virtualization to run SnapOtter"**：重新啟動並進入電腦的韌體設定（通常是開機後立即按 F2、F10、Del 或 Esc），開啟 Intel Virtualization Technology (VT-x)、AMD-V 或 SVM Mode，然後重新開啟 SnapOtter。如果已經開啟，請開啟「開啟或關閉 Windows 功能」，檢查是否勾選了「虛擬機器平台」。
- 重新啟動後出現 **"WSL still isn't ready"**：以管理員身分開啟 PowerShell，執行 `wsl --install --no-distribution`，如果 Windows 要求重新啟動就重新啟動，然後重新開啟 SnapOtter。
- **"WSL localhost forwarding is off"**：你的 `%USERPROFILE%\.wslconfig` 中有 `localhostForwarding=false`，所以視窗無法存取 WSL 內的 SnapOtter。請把它改成下面的內容，執行 `wsl --shutdown`，然後選擇 **Check again**。

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**：參見[記憶體與 AI 工具](#memory-and-ai)。
- **"Port 1349 is in use"**：關閉佔用該連接埠的程式並按一下 **Try again**，或按一下 **Use a different port**。更換連接埠會重置視窗儲存的偏好設定，例如主題、語言、已儲存的簽名和編輯器的自動儲存。
- **其他問題**：錯誤卡片上有 **Copy diagnostics**（會去掉你的使用者名稱和主目錄）和 **Repair runtime**（會重新下載執行階段並保留你的檔案）。

## 解除安裝 {#uninstall}

若要在應用程式已安裝時移除 SnapOtter 的執行階段、檔案和設定，請從 SnapOtter 選單選擇 **移除 SnapOtter 資料…**。它會要求確認、停止 SnapOtter、移除 SnapOtter 發行版及其磁碟，然後重新開啟設定畫面。你的其他發行版不受影響。

開啟 **Settings > Apps**，選擇 **SnapOtter**，然後選擇 **Uninstall**。解除安裝程式會詢問是否刪除應用程式資料：

- 不勾選該核取方塊可保留你的檔案庫。SnapOtter 發行版及其磁碟會保留，重新安裝 SnapOtter 後會自動接上它們。
- 勾選則會移除所有內容，包括 SnapOtter 發行版及其磁碟。你的其他發行版不受影響。
