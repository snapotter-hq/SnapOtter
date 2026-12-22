---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 27e245b71192
i18n_hash_version: 2
---
# SnapOtter Mac 版 {#snapotter-for-mac}

SnapOtter 桌面應用程式在你自己的 Mac 上執行與 Docker 映像檔相同的工具，無需 Docker。它在 Apple 的 Virtualization 框架提供的小型 Linux 虛擬機器中執行 SnapOtter，只有 SnapOtter 視窗可以與之通訊。它面向 Apple 晶片（M1 或更新機型）建置，需要 macOS 14 或更高版本，並在 macOS 26 上測試過。不支援 Intel Mac。

## 安裝 {#install}

1. 從[下載頁面](https://snapotter.com/download)下載磁碟映像檔（直接連結：`https://dl.snapotter.com/latest/SnapOtter.dmg`），開啟它，把 SnapOtter 拖到「應用程式」中。
2. 開啟 SnapOtter。首次啟動會下載執行階段（約 0.9 GB），驗證其簽章和檢查碼，並解壓縮到約 5.1 GB。在我們的測試 Mac 上，下載完成後的解壓縮在 M2 Max 上用了 24 秒，在 M4 MacBook Air 上用了 39 秒。請預留約 11 GB 的可用磁碟空間。

應用程式會檢查新版本。你可以在 SnapOtter 選單中關閉它（參見[更新](#updates)）。

設定畫面上有一個 **Share anonymous usage and crash reports** 核取方塊。它不會傳送檔案名稱、檔案內容或個人資訊，之後你也可以在 Settings 中更改。

### Gatekeeper {#gatekeeper}

該應用程式使用 Apple Developer ID 簽章並經過 Apple 公證，所以它的開啟方式與其他 Mac 應用程式一樣。簽署身分是 "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)"。要檢查它，請執行 `codesign -dv --verbose=2 /Applications/SnapOtter.app`，並查看 `Authority` 和 `TeamIdentifier` 這兩行。macOS 可能會讓你確認一次，是否要開啟從網際網路下載的應用程式。如果它提示無法驗證該應用程式，說明下載檔案很可能已損壞或被竄改。請刪除它，重新下載，並[驗證下載檔案](#verify)。

### 驗證下載檔案 {#verify}

每個版本在安裝檔旁邊都有一個 `SHA256SUMS` 檔案。請使用下載頁面上帶版本號的連結，這樣檔案名稱才與檢查碼檔案一致：

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

把結果與 `SHA256SUMS` 中該檔案對應的那一行進行比較。檢查碼檔案同樣使用 [minisign](https://jedisct1.github.io/minisign/) 簽章（`SHA256SUMS.minisig`）；公鑰是儲存庫中 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) 裡的 `current` 經 base64 解碼後的第二行。公證是 Apple 自己的檢查，所以磁碟映像檔本身沒有 minisign 簽章。

## 啟動與關閉 {#startup-and-shutdown}

完成設定後，在 M2 Max 上冷啟動約 6 到 7 秒即可就緒（M4 Air 上為 11 秒），最近執行過的話約 5 到 6 秒（Air 上為 8 秒）。按 Cmd+Q 結束會在約 3 秒內乾淨地停止所有處理序。關機或重新啟動 Mac 也會如此。

如果斷電或強制重新啟動，你可能會丟失最後幾秒的更改。早已完成的檔案是安全的。

## 開啟檔案 {#open-files}

對於工具支援的檔案類型，SnapOtter 會出現在 Finder 的 **Open With** 選單中。以這種方式開啟支援的檔案、使用 `open -a SnapOtter.app <file>`，或將檔案拖到 Dock 中的 SnapOtter 圖示上，都會將視窗帶到前景，並把檔案載入對應的工具中。而將檔案拖到 SnapOtter 視窗上時，會使用工具的拖放區域。

## 記憶體與 AI 工具 {#memory-and-ai}

SnapOtter 會把 Mac 一半的記憶體分給它的虛擬機器，最少 4.5 GB，最多 8 GB：

| 你的 Mac | SnapOtter 的虛擬機器 |
|---|---|
| 8 GB | 4.5 GB |
| 16 GB 或更多 | 8 GB |

虛擬機器用過的記憶體會一直歸它所有，直到你結束 SnapOtter。在 8 GB 的 Mac 上，用完後請結束 SnapOtter。

AI 工具執行在 Mac 的處理器上。Apple 不允許虛擬機器存取 GPU，因此這些工具可以執行，但比在顯示卡上慢。文字辨識（OCR）的最佳品質等級在 4.5 GB 的配置下也能執行，所以每一款受支援的 Mac 都能使用。

## 磁碟空間 {#disk-space}

你的檔案和 AI 模型都存放在一個磁碟映像檔中，即 `~/Library/Application Support/SnapOtter/vm/data.img`。Finder 把它顯示為 256 GB，但它實際只佔用 SnapOtter 已寫入的空間。請使用「取得資訊」並查看「磁碟上」的大小。首次啟動後約為 430 MiB，安裝 OCR 模型後約為 860 MiB。在 SnapOtter 中刪除檔案會把空間還給你的 Mac。SnapOtter 的殼層設定（例如儲存的連接埠和更新檢查）保存在 `~/Library/Application Support/SnapOtter/shell.json` 中，儲存的瀏覽器資料（簽名、範本、編輯器自動儲存）保存在 `~/Library/WebKit/com.snapotter.desktop` 中。

SnapOtter 檢查的是 Mac 的可用空間，而不是磁碟映像檔的，因為真正會耗盡的是前者。可用空間低於 5 GB 時會顯示警告。低於 2 GB 時，它會在寫入開始失敗之前停止虛擬機器，待你釋放空間並選擇 **Try again** 後再重新啟動。

## 備份 {#backups}

SnapOtter 會把它的 `vm/` 資料夾排除在「時光機」之外，因此你儲存的檔案庫不會被備份。請下載你想保留的內容，或用其他方式複製出來。

## 網路 {#network}

虛擬機器可以存取網際網路，下載 AI 模型時需要用到。Mac 之外的任何設備都無法存取 SnapOtter。

## 更新 {#updates}

SnapOtter 在啟動一分鐘後檢查 `dl.snapotter.com` 是否有新版本，之後每天檢查一次。該請求不帶任何識別碼，並且與分析相互獨立：在 SnapOtter 選單中用 **Check for Updates Automatically** 即可關閉，你也可以隨時使用 **Check for Updates…**。有新版本時，SnapOtter 會先詢問你，然後才下載任何內容。它會驗證下載檔案的簽章，替換應用程式並重新啟動。如果仍有任務或上傳在執行，會在重新啟動前再次詢問。

## 資料存放位置 {#where-things-live}

| 內容 | 位置 |
|---|---|
| 應用程式 | `/Applications/SnapOtter.app` |
| 執行階段、你的檔案、設定 | `~/Library/Application Support/SnapOtter/`（磁碟映像檔位於其 `vm/` 資料夾中） |
| 日誌 | `~/Library/Application Support/SnapOtter/logs/` |

## 故障排除 {#troubleshooting}

- 首次啟動時出現 **"SnapOtter can't be opened"**：參見 [Gatekeeper](#gatekeeper)。
- **"Port 1349 is in use"**：關閉佔用該連接埠的程式並按一下 **Try again**，或按一下 **Use a different port**。更換連接埠會重置視窗儲存的偏好設定，例如主題、語言、已儲存的簽名和編輯器的自動儲存。
- **其他問題**：錯誤卡片上有 **Copy diagnostics**（會去掉你的使用者名稱和主目錄）和 **Repair runtime**（會重新下載執行階段並保留你的檔案）。

## 解除安裝 {#uninstall}

1. 結束 SnapOtter。
2. 把 SnapOtter 從「應用程式」拖到垃圾桶。
3. 如果也要刪除你的資料，請在把應用程式拖進垃圾桶之前，從 SnapOtter 選單選擇 **移除 SnapOtter 資料…**，或在結束後移除 `~/Library/Application Support/SnapOtter`、`~/Library/WebKit/com.snapotter.desktop`、`~/Library/Caches/com.snapotter.desktop` 和 `~/Library/Preferences/com.snapotter.desktop.plist`。只把應用程式拖進垃圾桶會保留這些資料。
