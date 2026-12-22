---
description: "SnapOtter 收集哪些匿名使用資料、何時傳送、桌面端首次設定的選擇如何運作，以及管理員如何關閉整個執行個體的產品分析。"
i18n_source_hash: c4234a7a9ccd
i18n_provenance: human
i18n_output_hash: 1b7564c493e7
i18n_hash_version: 2
---

# SnapOtter 收集的內容 {#what-snapotter-collects}

Anonymous Product Analytics 在每個執行個體上預設開啟。伺服器安裝首次執行時不會跳出提示：管理員可以在 Settings > System > Privacy 中為整個執行個體關閉它，關閉後會停止傳往 PostHog 與 Sentry 的所有分析流量和當機報告。桌面應用程式會在首次設定時詢問，並顯示一個預先勾選的 **分享匿名使用情況與當機報告** 核取方塊。開始設定前保留或取消勾選；取消勾選會讓執行環境以 `SNAPOTTER_ANALYTICS_DEFAULT=off` 啟動，因此分析從關閉狀態開始，直到您在設定中重新開啟之前，不會向 PostHog 或 Sentry 傳送任何內容。

開啟分析後，SnapOtter 會向 PostHog 傳送執行了哪些工具與管線、耗時多久、是否成功、錯誤代碼與檔案數量，以及執行個體的匿名 ID、版本、CPU 架構、作業系統、安裝類型和是否有 GPU。當機報告會傳送到 Sentry，其中的檔案名稱、路徑、電子郵件與引號內的值都已被移除。它絕不會傳送您的檔案、檔案名稱或路徑、檔案內容、OCR 輸出或擷取的文字、影像中繼資料，也不會傳送您的帳號身分。PostHog 和 Sentry 是分析與當機報告僅有的兩個目的地，關閉分析後伺服器不會向任何一方傳送內容。分析之外的請求另行處理：下文說明的桌面更新檢查、您選擇下載的執行環境與更新、從 Hugging Face 下載的選用 AI 模型與套件，以及事件列表中介紹的 SnapOtter 公開網站。 每個伺服器與瀏覽器事件也會附帶應用程式版本、部署模式和執行個體的匿名 ID。

## 我們傳送的事件(啟用時) {#events-we-send-when-enabled}

- instance_started：每次啟動時一次，包含應用程式版本、CPU 架構、作業系統、部署模式（`deploy_mode`: `embedded`、`external`、`native` 或 `desktop`）以及是否有 GPU。桌面端還會傳送應用程式外殼回報的主機資訊：主機作業系統（`host_os`）、主機 CPU 架構（`host_arch`，應用程式外殼回報的主機 CPU，讓模擬執行的執行環境也能呈現）、安裝格式（`install_format`：`exe-nsis`、`dmg`、`appimage`、`deb`）、執行環境後端（`runtime_backend`：`wsl2`、`vz-vfkit` 或 `bwrap`）、以整數 GB 計的 RAM（`host_ram_gb`）與 CPU 數量（`host_cpus`），以及作為區間下限的可用磁碟空間（`host_free_disk_gb`）（0、10、25、50、100、250、500、1000 或 2000 GB）。
- auth_login 和 auth_login_failed：使用密碼或 OIDC 登入成功還是失敗，密碼失敗時另附固定的失敗原因（絕不會包含使用者名稱或電子郵件）。
- tool_used：工具 ID、狀態、耗時、類別、是否為 AI 工具，失敗時的錯誤代碼，以及單獨回報某一階段的工具的步驟名稱（Passport Photo 的分析步驟）。
- pipeline_executed：步驟數、工具 ID、批次旗標、檔案數量、耗時、狀態。
- ai_bundle_action：套件 ID、動作（`install_started`、`installed`、`install_failed`、`uninstalled`、`reset_environment`、`imported`）、耗時，安裝失敗時另含來自固定清單的失敗類別（`oom`、`network`、`disk`、`checksum`、`cpu_unsupported`、`timeout`、`other`）。安裝程式輸出、路徑和錯誤訊息絕不會傳送。
- 桌面設定：當設定或啟動嘗試開始、到達就緒狀態或失敗時傳送 `desktop_setup_started`、`desktop_setup_completed` 和 `desktop_setup_failed`。它們附帶觸發方式（`setup`、`upgrade`、`launch`、`retry`、`wake`）、耗時、失敗階段（`failed_stage`：`prereq`、`download`、`verify_sig`、`extract`、`vm_boot`、`health_timeout`、`disk_low`）、固定的 snake_case 錯誤代碼、Windows WSL 狀態（`ready`、`unsupported_arm`、`missing_virt`、`missing_wsl`）以及主機資訊（`host_os`、`install_format`、`runtime_backend`）。
- 桌面先決條件與更新：先決條件卡片操作結束時傳送 `desktop_prereq_action`，附帶先決條件（`apparmor_policy`、`wsl_install`、`wsl_memory`、`wsl_update`、`wsl_reboot`、`blocked`）、結果（`completed`、`reboot_required`、`declined`、`failed`）以及失敗時的錯誤代碼。更新檢查結束時傳送 `desktop_update_checked`，附帶觸發方式（`auto`、`manual`）、結果（`up_to_date`、`available`、`failed`、`unavailable`）、選用的已簽章 `target_version` 以及主機資訊。下載、安裝或拒絕結束時傳送 `desktop_update_action`，附帶操作（`declined`、`download_started`、`download_completed`、`download_failed`、`install_started`、`install_completed`、`install_failed`）、選用的 `target_version` 以及主機資訊。應用程式會自行將這些事件傳送到 PostHog，因此從未完成的設定也會計入；電腦離線時，這些事件會保存在磁碟上。它們只附帶固定的列舉值、識別碼形式的代碼和版本：不包含路徑、檔案名稱、訊息或更新器的原始錯誤。
- 桌面應用程式啟動：每次開啟應用程式時傳送 `desktop_launched`，包含是否為首次執行（`first_run`）以及上次執行如何結束（`previous_exit`：`none`, `clean`, `crash`, `killed`, `reboot`, `update`）。每個桌面事件還包含作業系統版本（`os_version`）、CPU 架構，以及應用程式、執行環境和網頁檢視的版本（`shell_version`, `engine_version`, `webview_version`）。
- feedback_submitted 和 onboarding_survey_submitted：送出的意見回饋與首次設定調查的回答，附帶來源、調查 ID 與提示變體。只有在您勾選聯絡許可方塊時才會傳送聯絡人姓名、電子郵件與公司。
- 前端使用情況：開啟了哪些工具頁面（`tool_opened`）、新增的檔案（`file_added`，僅數量）、啟動的工具（`tool_started`）、下載（`result_downloaded`）、儲存（`result_saved`）、搜尋（`search`，僅結果數量）、已處理的批次（`batch_processed`）、AI 套件提示與請求（`ai_bundle_prompted`、`ai_bundle_requested`）、錯誤邊界攔截的 React 當機（`tool_client_error`）、開啟編輯器、使用編輯器工具、編輯器匯出狀態與失敗原因（`editor_opened`、`editor_tool_used`、`editor_exported`）、開啟管線、新增步驟、儲存與選擇範本（`pipeline_opened`、`pipeline_step_added`、`pipeline_saved`、`pipeline_template_selected`）、點擊入門工作（`starter_job_clicked`）與工具建議、在首頁拖放檔案（`home_file_dropped`）與工具建議（`home_tool_suggestion_clicked`）、顯示並接受自動化提示，以及點擊贊助商。
- 意見回饋提示：提示顯示或關閉時（`feedback_prompt_shown`、`feedback_prompt_dismissed`），附帶來源、調查 ID、變體與關閉方式（`close`、`dont_ask_again` 或 `snooze`）。
- 降級執行：當一次執行的同步回應在上傳完成後失敗、瀏覽器改走非同步串流時傳送 `tool_run_degraded`，包含工具 ID、批次旗標、觸發原因（`socket`、`timeout` 或 `http-<status>`，例如 `http-502`）以及是否已看到進度。
- 頁面瀏覽：路由變更時的 `$pageview`、`$pageleave` 與 `$web_vitals`。傳送前會移除查詢字串、片段、行銷活動參數與廣告點擊 ID。
- SnapOtter 公開網站：snapotter.com、docs.snapotter.com 與 demo.snapotter.com 是我們自己的行銷與文件網站，與您的執行個體分開。官網與文件站使用 PostHog 收集頁面瀏覽、點擊、遮蔽輸入後的會話重播、熱度圖、無效點擊與網頁指標，使用第一方 Cookie 且沒有同意橫幅；三個網站也都使用不使用 Cookie 的 Cloudflare Web Analytics。官網記錄 `landing_cta_clicked`，包含點擊了哪個按鈕、所在位置、連結與頁面語言。
- 當機報告：錯誤類型、經過遮蔽的錯誤訊息（已移除檔案名稱、路徑、電子郵件與引號內的值）、僅含檔案基本名稱的原始碼堆疊，以及對於 AI 工具，僅含檔案基本名稱的 Python 回溯。
- 桌面應用程式當機報告：當應用程式本身當機、停止回應，或無法設定或啟動執行環境時，即使執行環境沒有執行，應用程式也會自行向 Sentry 傳送報告。報告包含故障類型、錯誤代碼、函式位址、上述版本，以及用固定詞語記錄的應用程式最後幾個步驟。報告絕不包含記錄檔文字、路徑、檔案名稱或應用程式記憶體的副本。

## 我們絕不收集的內容 {#what-we-never-collect}

- 檔案名稱或路徑
- 檔案內容
- OCR 輸出文字
- 影像中繼資料(EXIF)
- 擷取的文件文字
- 您的帳號身分

與任何伺服器一樣,PostHog 能看到每個請求來自的 IP 位址。瀏覽器分析會經過您執行個體自己的 `/ingest` 代理,因此 PostHog 看到的是執行個體的位址,而不是最終使用者的位址;伺服器事件則傳送一個預留位置來取代。我們的 PostHog 專案會捨棄它看到的位址而不是儲存它。

## 更新通知 {#update-notices}

開啟分析期間,伺服器每隔幾小時會使用執行個體的匿名 ID 和版本向 PostHog 詢問最新的 SnapOtter 版本是哪個。有更新版本時,管理員會看到一則附有版本說明連結的通知。關閉通知後,它會一直隱藏到下一個版本。不會替您安裝或下載任何內容,關閉分析後伺服器也不會再詢問。

桌面應用程式的做法不同。它從不詢問 PostHog，而是在啟動一分鐘後檢查 `dl.snapotter.com` 是否有新版本，此後每天一次，使用不帶任何識別碼的一般請求。這項檢查有自己的開關，即 SnapOtter 選單中的 **Check for Updates Automatically**，預設為開啟，與分析開關各自獨立。關閉後，SnapOtter 只會在你選擇 **Check for Updates…** 時檢查。在你同意之前，不會下載或安裝任何內容。 開啟分析時，應用程式會將檢查結果與任何更新操作作為上方的桌面事件回報；關閉分析時，檢查仍會執行，但不會回報任何內容。

## 關閉方法 {#turning-it-off}

管理員:在 Settings > System > Privacy 中將 "Anonymous Product Analytics" 關閉。它會立即停止，對整個執行個體生效，之後不會再向 PostHog 或 Sentry 傳送任何內容。在桌面應用程式中，首次設定時取消勾選 **分享匿名使用情況與當機報告** 核取方塊，會在執行環境啟動前達到同樣效果。若要建置一個永遠不會傳送資料的映像檔，請設定 `SNAPOTTER_ANALYTICS=off` 建置參數。在伺服器環境中使用相同的 `SNAPOTTER_ANALYTICS=off` 寫法，也能在執行階段作為緊急關閉開關生效，無須重新建置，同時還可使用 `SNAPOTTER_TELEMETRY=off` 和 `ANALYTICS_ENABLED=false`（這些變數也接受 0 和 false）；已發布的 Docker Compose 檔案會將這些變數轉送給容器。關閉分析不會停止上文說明的桌面更新檢查，也不會停止您自行發起的下載，例如更新以及來自 Hugging Face 的選用 AI 模型或套件。

在桌面應用程式中，Settings > System > Privacy 是唯一可以關閉它的地方。執行環境停止期間，應用程式也會記住你的選擇，不傳送任何內容，並刪除仍在等待傳送的報告。設定完成後才能使用此選項。如果希望在此之前也不傳送任何內容，請在開啟 SnapOtter 之前為你的使用者帳戶設定環境變數 `SNAPOTTER_TELEMETRY=off`。

若要讓新的執行個體一開始就關閉分析，請在伺服器第一次啟動之前，將 `SNAPOTTER_ANALYTICS_DEFAULT=off` 加入伺服器環境中。使用 Docker Compose 時，請把它放在應用程式服務的 `environment:` 下，因為只在 `.env` 中設定不會傳到容器裡。
