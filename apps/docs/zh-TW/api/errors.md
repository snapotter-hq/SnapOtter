---
title: "錯誤碼"
description: "錯誤回應的內容結構、穩定的錯誤碼，以及各項錯誤的處理方式。"
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: bdd0a93377b2
i18n_hash_version: 2
---

# 錯誤碼 {#error-codes}

每個 JSON 錯誤回應都具有相同的結構：

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| 欄位 | 是否一定存在 | 說明 |
|-------|----------------|---------|
| `error` | 是 | 供人閱讀的訊息，可安全地顯示給使用者。請勿對其進行解析。 |
| `code` | 是 | 穩定且可供機器讀取的代碼。請依此進行分支處理。 |
| `requestId` | 是 | 伺服器為此請求指派的 ID。回報問題時請附上，它與伺服器日誌相符。 |
| `details` | 有時 | 部分 4xx 錯誤的額外背景資訊，例如驗證訊息。 |

訊息可能在不同版本之間變動，代碼則不會，因此請依據 `code` 撰寫用戶端邏輯。

## 依 HTTP 狀態碼產生的代碼 {#status-codes}

當路由未設定自己的代碼時，伺服器會依狀態碼推導出一個代碼：

| HTTP 狀態碼 | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

其他任何 4xx 會回退為 `BAD_REQUEST`，其他任何 5xx 則回退為 `INTERNAL_ERROR`。

路由可以設定更具體的代碼，此時回應會改為帶有該代碼。例如，因缺少 AI 套件而無法執行的工具，會回傳該功能專屬的代碼。這些代碼會在引發它們的功能中說明。

## 驗證與存取 {#auth-codes}

| `code` | 狀態碼 | 處理方式 |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | 請傳送 `Authorization: Bearer <token>`，並帶上工作階段權杖或 API 金鑰（`si_...`）。 |
| `FORBIDDEN` | 403 | 憑證有效但缺少該權限。請向管理員申請權限。 |
| `MUST_CHANGE_PASSWORD` | 403 | 此帳號必須先變更密碼，才能呼叫其他端點。請使用工作階段權杖呼叫 `POST /api/auth/change-password`，然後重試。 |
| `USER_DISABLED` | 403 | 此帳號已停用，必須由管理員重新啟用。 |
| `LOGIN_THROTTLED` | 429 | 登入失敗次數過多，請稍候再試。 |
| `VALIDATION_ERROR` | 400 | 請求內容或參數未通過驗證。`details` 會指出問題所在。 |

首次執行時的管理員帳號為 `admin`，密碼為 `admin`，除非 `DEFAULT_USERNAME` 或 `DEFAULT_PASSWORD` 已將其變更。除非設定了 `SKIP_MUST_CHANGE_PASSWORD`，否則在密碼變更之前，該帳號的每次呼叫都會得到 `MUST_CHANGE_PASSWORD`。

## 工作 {#job-codes}

失敗的工作會在工作本身回報原因，而不是透過 HTTP 錯誤。請讀取 `error.code` 與 `error.message`，來源為 `GET /api/v1/jobs/{jobId}`。請參閱[進度追蹤](/zh-TW/api/rest#progress-tracking)。

當失敗由 worker 產生時，失敗的工作會保留 `error.code` 和 `error.httpStatus`：工具輸入錯誤（400）、輸入已消失（`INPUT_MISSING`，410）、處理逾時（`PROCESSING_TIMEOUT`，422）、儲存名稱被拒絕（`INVALID_STORED_NAME`，400），或伺服器故障（5xx）。等待該工作的路由也會傳回相同的狀態和 code。其他失敗只會附上訊息，路由會傳回 `422 Processing failed`。

::: info 升級說明
在此變更之前，因 4xx 錯誤而失敗的 worker 只會保留訊息，因此 `INPUT_MISSING`、`PROCESSING_TIMEOUT` 和 `INVALID_STORED_NAME` 都會以 `422 Processing failed` 傳回，且沒有 `code`。請根據 `code` 而不是狀態進行判斷：現在會傳遞作者設定的狀態，以及相應的 code。
:::

| `code` | 說明 | 處理方式 |
|--------|---------|------------|
| `CANCELED` | 工作已被使用者取消。這不是 HTTP 狀態碼。進度事件會帶有 `phase: failed` 與此代碼。 | 視為使用者取消，請勿自動重試。 |
| `INPUT_MISSING` | 輸入檔案在工作執行前已被移除。 | 請重新上傳檔案。 |
| `ENGINE_UNAVAILABLE` | 伺服器上有必要的引擎無法啟動。 | 請在管理員修復安裝後重試。 |
| `JOB_STALLED` | 不會回傳給用戶端，僅用來標記伺服器的錯誤報告。工作程序遺失工作鎖定的次數超過佇列允許的上限，通常是因為伺服器重新啟動，或記憶體或 CPU 不足。該工作會失敗，並附上說明其遭到中斷的訊息。 | 請重試。若持續發生，請為伺服器增加記憶體，或調低 `CONCURRENT_JOBS`。 |

## 驗證與 MFA {#mfa-codes}

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | MFA 政策要求使用者註冊，但此執行個體無法為使用者註冊（沒有企業授權）。有授權的執行個體會改為回傳 200 與 `requiresMfaEnrollment: true`，並引導使用者完成註冊。 | 請勿重試。管理員必須變更政策，或使用離線復原 CLI。 |
| `MFA_POLICY_UNAVAILABLE` | 503 | 伺服器在登入期間無法讀取 MFA 政策。 | 請稍後重試登入。 |
| `INVALID_CODE` | 401 | TOTP 或復原碼不正確。 | 請向使用者索取新的代碼後重試。重複失敗最終會得到 `MFA_ATTEMPTS_EXHAUSTED`。 |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | 錯誤的代碼次數過多，驗證挑戰已被捨棄。 | 請重新開始登入以取得新的驗證挑戰。 |
| `MFA_EXPIRED` | 401 | MFA 或註冊的驗證挑戰已過期或不相符。 | 請重新開始登入。 |
| `MFA_NOT_CONFIGURED` | 401 | 此帳號沒有 TOTP 密鑰，因此無法檢查代碼。 | 請先註冊 MFA，再以代碼登入。 |
| `MFA_ALREADY_ENABLED` | 409 | 此帳號已啟用 MFA。 | 請勿再次註冊。 |
| `NO_PHOTOS_FOUND` | 400 | 頁面中未偵測到獨立照片。 | 請降低背景閾值或照片最小尺寸，然後重試。 |
| `NO_PENDING_ENROLLMENT` | 400 | 收到註冊確認，但沒有待處理的註冊。 | 請先呼叫註冊端點。 |
| `MFA_NOT_ENABLED` | 400 | 此動作需要啟用 MFA，但此使用者尚未啟用。 | 請略過此動作，或先啟用 MFA。 |
| `MFA_DECRYPTION_FAILED` | 500 | 儲存的 TOTP 密鑰無法解密。 | 需由營運人員處理。這通常表示加密金鑰已變更。請檢查 `DATA_ENCRYPTION_KEY` 與 `DATA_ENCRYPTION_KEY_PREVIOUS`。 |
| `DECRYPTION_FAILED` | 500 | 儲存的值（設定、webhook 驗證標頭或 TOTP 密鑰）無法解密。 | 同上，需由營運人員處理。請勿重試。 |
| `IDLE_TIMEOUT` | 401 | 工作階段因閒置一段時間而過期。 | 請重新登入。 |
| `INVALID_PASSWORD` | 401 | 變更密碼時，目前的密碼不正確。 | 請向使用者詢問目前的密碼。 |
| `PASSWORD_CHANGED` | 409 | 在此請求執行期間，密碼已在另一個工作階段中變更，或已被管理員重設。 | 請重新登入。 |
| `OIDC_NO_PASSWORD` | 400 | 對透過 SSO 建立的帳號要求變更或重設密碼。 | 請引導使用者前往身分提供者。 |

## OIDC {#oidc-codes}

登入期間的 OIDC 失敗不會回傳 JSON 內容。登入路由會以通用的原因重新導向至登入頁面，稽核日誌則會記錄代碼。當無法連線到身分提供者時，登出路由仍會結束本機工作階段。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | 無（重新導向） | 簽發者 URL 為 `http`，但 `EXTERNAL_URL` 為 `https`，因此用戶端拒絕進行探索。 | 管理員：請透過 `https` 提供簽發者，或透過 `http` 執行此執行個體。 |
| `OIDC_DISCOVERY_TIMEOUT` | 無（重新導向） | 簽發者的探索逾時。 | 請確認伺服器可以連線到簽發者，然後重試。 |
| `OIDC_DISCOVERY_FAILED` | 無（重新導向） | 探索因其他原因失敗。 | 請檢查簽發者 URL 與伺服器的對外連線。 |
| `OIDC_END_SESSION_INVALID` | 無（登出繼續） | 身分提供者的 `end_session_endpoint` 不是有效的 URL。本機工作階段仍會被清除。 | 管理員：請修正提供者的中繼資料。 |
| `OIDC_END_SESSION_SCHEME` | 無（登出繼續） | `end_session_endpoint` 使用了伺服器不允許的配置。本機工作階段仍會被清除。 | 管理員：請修正提供者的中繼資料。 |

## SAML {#saml-codes}

SAML 失敗不會設定 `code`。失敗的斷言會以 `saml_auth_failed` 重新導向至登入頁面，原因則記錄在 `SAML_LOGIN_FAILED` 稽核事件中。

## SCIM {#scim-codes}

SCIM 路由傳回 RFC 7644 錯誤封套（`schemas`、`detail`、`status`，有時還有 `scimType`）。大多數失敗不會設定 `code`；授權拒絕會加入 `ENTERPRISE_REQUIRED`。請依 HTTP 狀態，以及存在時的 `code` 進行分支。

## 團隊、角色與使用者 {#team-role-codes}

重複的團隊或角色名稱會回傳通用的 `CONFLICT`，找不到團隊或角色則會回傳 `NOT_FOUND`。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | 呼叫者的角色不允許此變更。目標的權限高於呼叫者、該角色為內建角色，或請求授予了呼叫者本身不具備的權限。 | 請勿重試。請向權限更高的使用者求助。 |
| `UNKNOWN_ROLE` | 400 | 角色 ID 與任何現有角色都不相符。 | 請修正角色 ID。可列出角色來查找。 |
| `UNKNOWN_TEAM` | 400 | 團隊 ID 與任何現有團隊都不相符。 | 請修正團隊 ID。 |
| `SELF_DEMOTE` | 400 | 管理員嘗試移除自己的管理員角色。 | 請由另一位管理員進行變更。 |
| `SELF_DELETE` | 400 | 管理員嘗試刪除自己的帳號。 | 請由另一位管理員刪除。 |
| `LAST_ADMIN` | 使用者路由為 400，GDPR 清除路由為 409 | 此變更會導致沒有任何管理員，或清除了包含所有管理員的團隊。 | 請先將另一位使用者設為管理員。 |
| `USER_LIMIT_REACHED` | 403 | 此執行個體已達 `MAX_USERS` 上限。 | 請移除一位使用者，或調高 `MAX_USERS`。 |

## 排程管線 {#schedule-codes}

`/api/v1/schedules` 路由使用以下代碼。資料夾路徑相對於營運人員設定的 `WATCH_FOLDERS_ROOT`。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | 伺服器未設定 `WATCH_FOLDERS_ROOT`，因此無法建立、編輯或執行排程。列出與暫停仍可使用。 | 請管理員設定 `WATCH_FOLDERS_ROOT` 並重新啟動。 |
| `INVALID_CRON` | 400 | cron 運算式不是五個有效欄位，或指定了一個永遠不會出現的日期。 | 使用 `minute hour day-of-month month day-of-week`，例如 `0 2 * * *`。 |
| `INVALID_TIMEZONE` | 400 | 時區不是 IANA 名稱。 | 使用 `Europe/Berlin` 這類名稱，或 `UTC`。 |
| `INVALID_WATCH_FOLDER` | 400 | 資料夾為空、是絕對路徑、是隱藏資料夾、包含 `..`，或不是目錄。 | 傳送一般的相對路徑，例如 `incoming`。 |
| `WATCH_FOLDERS_OVERLAP` | 400 | 輸入與輸出資料夾相同，或其中一個位於另一個內部。 | 選擇兩個互相獨立的資料夾。 |
| `WATCH_FOLDER_ESCAPE` | 400 | 資料夾解析到了 `WATCH_FOLDERS_ROOT` 之外。 | 請將資料夾放在根目錄之內。 |
| `WATCH_FOLDER_SYMLINK` | 400 | 資料夾或 `.processed` 是符號連結。 | 請使用真實目錄。 |
| `WATCH_FOLDER_NOT_FOUND` | 400 | 資料夾不存在，且無法建立。 | 請檢查路徑與根目錄的權限。 |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` 無法建立、不存在，或不是目錄。 | 請管理員修正根目錄的路徑與權限。 |
| `SCHEDULE_RUNNING` | 409 | 此排程已有一次執行正在進行。 | 等待其完成後再執行。 |
| `LIMIT_REACHED` | 400 | 該使用者的排程數量已達上限。 | 刪除一個不再使用的排程。 |

## 功能與 AI 套件 {#feature-codes}

需要選用 AI 套件的工具、批次執行與管線會使用這些代碼。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409，或智慧裁切的人臉模式為 400 | 工具，或管線或批次中的某個步驟，需要尚未安裝的套件。內容包含 `feature`（套件 ID）與 `featureName`。 | 請在設定中安裝該套件，然後重試。 |
| `FEATURE_CPU_UNSUPPORTED` | 409 | 安裝或離線匯入遭到拒絕，因為該套件的 x86-64 函式庫需要 AVX，而此伺服器的 CPU 不支援。沒有下載或安裝任何內容。內容包含 `feature`（套件 ID）與 `reason`（`cpu-no-avx`）。`GET /api/v1/features` 會以 `compatibility: "incompatible"` 與 `compatibilityReason: "cpu-no-avx"` 回報同一個套件。 | 請在支援 AVX 的 CPU 或 arm64 上執行 SnapOtter。其他套件仍可安裝。 |
| `FEATURE_INSTALL_BUSY` | 409 | 取消遭到拒絕，因為安裝程式正在寫入共用的 AI 環境，在此時停止它會破壞所有已安裝的 AI 工具。 | 請等待安裝完成，若不想保留該套件，再將其解除安裝。 |
| `install-lock-perms` | 503 | 資料磁碟區上的 AI 安裝鎖定檔案屬於其他使用者，且任何人都能存取，因此安裝程式不會取得鎖定。 | 由管理員調整資料磁碟區的擁有權，讓 `PUID` 和 `PGID` 與應用程式使用者一致，或刪除 `<data>/ai/install.flock`，然後重試。 |
| `FEATURE_INCOMPATIBLE` | 501，或快速 OCR 收到它無法讀取的語言時為 400 | 已安裝的功能無法提供所要求的品質或語言。 | 請變更設定，或安裝支援該項目的套件。 |
| `ENGINE_UNAVAILABLE` | 503 | 必要的引擎無法啟動，或在請求通過驗證後 OCR 執行環境被移除。 | 請在管理員修復或重新安裝該功能後重試。 |
| `BROWSER_NOT_AVAILABLE` | 503 | 未安裝 Chromium，因此 HTML 轉圖片無法執行。 | 請管理員安裝該瀏覽器。 |
| `BROWSER_CRASHED` | 503 | 截圖用的瀏覽器在算繪時當機。 | 請重試該請求。 |

## 工具 {#tool-codes}

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | 上傳的輸入檔案在工作執行前已被移除。 | 請重新上傳檔案並提交工作。 |
| `ANALYSIS_EXPIRED` | 410 | 證件照分析在產生前已過期。 | 請重新分析照片，然後再產生。 |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | 去背結果在後續步驟前已過期。 | 請重新去背。 |
| `NOT_ANIMATED` | 400 | 移除 GIF 背景收到的是靜態圖片。 | 靜態圖片請使用移除背景。 |
| `TOO_MANY_FRAMES` | 400 | 動畫的影格數超過伺服器允許的上限（`GIF_BG_MAX_FRAMES`）。 | 請傳送較短的動畫，或請管理員調高上限。 |
| `TOO_MANY_PIXELS` | 400 | 動畫的畫布大小乘以影格數，超過伺服器的上限：移除 GIF 背景為 268,402,689 像素（16383 x 16383），其他動畫工具則為 GIF 工作負載上限。 | 請減少影格數，或傳送較小的動畫。 |
| `MULTI_FRAME_UNSUPPORTED` | 400 | AI 圖片工具收到多頁 TIFF、動態 GIF 或 WebP，而輸出格式會保留每一個影格。這些工具一次只對一張圖片執行模型。 | 請將檔案拆分為個別的圖片。若工具有輸出格式設定，選擇 PNG 等靜態格式只會處理第一個影格。 |
| `IMAGE_TOO_LARGE` | 400 | 圖片的像素數超過解碼器可接受的範圍。 | 請傳送較小的圖片。 |
| `SVG_TOO_COMPLEX` | 400 | SVG 未能在 `JOB_TIMEOUT_FAST_S` 內完成點陣化。常見原因是 `<use>` 重複的圖形上套用了濾鏡，因為每一份複本都會重新繪製濾鏡。 | 請簡化濾鏡或重複的圖形，或請管理員調高上限。 |
| `RESULT_TOO_LARGE` | 400 | 這些設定會產生超出編碼器或像素上限所允許大小的圖片。 | 請使用較小的圖片，或能產生較小結果的設定。 |
| `DPI_UNSUPPORTED_FORMAT` | 400 | 設定圖片 DPI 收到 WebP、GIF、AVIF 或 JXL 檔案，而這些容器無法儲存列印解析度。 | 請先將圖片轉換為 PNG、JPEG 或 TIFF，再設定 DPI。 |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize 處理此圖片時超過引擎的時間限制。 | 嘗試使用更小的圖片或更大的目標尺寸。 |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice 或 pandoc 無法開啟該文件。文件可能已損毀、受密碼保護，或實際格式與副檔名不符。 | 請確認檔案能在辦公室軟體中開啟，然後重新傳送。 |
| `PDF_DAMAGED` | 400 | PDF 引擎發現文件結構損毀。 | 請先以修復 PDF 處理該檔案，然後重試。 |
| `PDF_PASSWORD_PROTECTED` | 400 | 此 PDF 已加密，這個工具無法開啟。 | 請先以解鎖 PDF 解鎖。 |
| `PASSWORD_REQUIRED` | 400 | Office 檔案已加密，但未提供密碼。 | 輸入用於開啟檔案的密碼，然後重試。 |
| `NOT_OFFICE_PACKAGE` | 400 | 檔案不是有效的 .xlsx、.docx 或 .pptx 套件，或其項目已損毀。 | 確認檔案能在 Office 應用程式中開啟，保留原始副檔名後重新上傳。 |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Office 套件解壓縮後超過 512 MB 的限制。 | 傳送較小的檔案，或移除內嵌媒體後重試。 |
| `ENCRYPTION_UNSUPPORTED` | 400 | 不支援此 Office 檔案的加密配置。 | 在 Office 應用程式中另存為現代的 .xlsx、.docx 或 .pptx，然後重試。 |
| `NO_AUDIO_TRACK` | 400 | 檔案沒有音訊工具可使用的音訊串流。 | 請傳送含有音訊的檔案。 |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg 無法讀取該音訊或影片：找不到封包、找不到編碼參數、找不到 `moov` atom，或資料無法解析。 | 請確認檔案能在媒體播放器中播放，或重新匯出，然後重試。 |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | 影片放大需要 GPU，而此伺服器上沒有可供 AI sidecar 使用的 GPU。 | 請在配備 NVIDIA GPU 的主機上執行 SnapOtter，或用影像放大工具逐格處理。 |
| `UPSCALE_VIDEO_LIMIT` | 400 | 片段超出了 `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` 或 `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`。訊息會指明是哪一項。 | 請縮短片段、選擇 2x，或請管理員調高限制。 |
| `VIDEO_FRAMES_UNREADABLE` | 400 | 影片放大無法讀取影片的影格率，或無法解碼任何影格。 | 請重新匯出片段後再試。 |
| `SOURCE_FPS_UNKNOWN` | 400 | 無法讀取來源影格率，因此無法計算倍數。 | 請改用目標影格率，或將片段以可讀取的影格率重新匯出。 |
| `AUDIO_DURATION_UNKNOWN` | 400 | 無法讀取音訊長度，因此無法規劃目標檔案大小。 | 請改用位元率模式，或重新匯出檔案後再試。 |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | 為檔案大小不隨位元率變化的輸出格式請求了目標大小：此處 Vorbis 為 VBR，FLAC 和 WAV 為無損。 | 請選擇 MP3 或 M4A 輸出，或切換到位元率模式。 |
| `AUDIO_TARGET_UNREACHABLE` | 400 | 目標小於音訊在支援的最低位元率下能達到的大小。 | 請選擇更大的目標，或先裁剪片段。 |
| `ENCODED_TEXT_INVALID` | 400 | Base64 編碼 / 解碼收到不是 Base64 的輸入。空白字元會被忽略，標準與 URL 安全字母表皆可接受。 | 請檢查文字中是否有多餘字元，或結尾被截斷。 |
| `DECODED_DATA_NOT_TEXT` | 400 | 該 Base64 有效，但解碼後是二進位資料，而非 UTF-8 文字。 | 請改用會儲存為檔案而非顯示文字的工具解碼。 |
| `PAGE_OUT_OF_RANGE` | 400 | 頁面範圍指定了 PDF 沒有的頁面。 | 請確認頁數，並傳送在頁數範圍內的區間。 |
| `INVALID_PAGE_RANGE` | 400 | 頁面範圍的語法無效。 | 請使用像 `1-3,5` 這樣的頁碼。 |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | 移除頁面被要求移除所有頁面。 | 請至少保留一頁。 |
| `NESTING_TOO_DEEP` | 400 | JSON 或 XML 的巢狀層級超過 100 層。 | 請先將文件扁平化，然後再轉換。 |
| `IMAGE_UNDECODABLE` | 400 | 無法解碼該圖片，或無法讀取其尺寸。檔案可能已損毀，或使用了解碼器不支援的編碼。 | 請從其他應用程式重新匯出圖片，或先轉換為 PNG 或 JPEG。 |
| `INVALID_SETTINGS` | 400 | 某項設定超出範圍，或不適用於此檔案：裁切範圍在圖片之外、縮放為零、動畫中沒有指定的 GIF 影格、不存在的證件照規格。`error` 文字會指出是哪項設定。 | 請修正 `error` 中指出的設定，然後重試。 |
| `CHART_DATA_INVALID` | 400 | 圖表製作工具無法從檔案讀取圖表資料：CSV 或 JSON 無法解析、沒有數值欄、列數超過伺服器的資料點上限，或含有負值。`error` 文字會說明是哪一種情況。 | 請傳送列數在上限以內的 CSV 或 JSON，每列包含一個標籤與一個大於或等於零的數字。 |
| `NO_FACE_DETECTED` | 400 | 證件照在圖片中找不到人臉。 | 請傳送光線良好、正面清晰的照片。 |
| `TARGET_SIZE_UNREACHABLE` | 400 | 壓縮或證件照的大小限制，即使縮小後也無法讓檔案低於要求的大小。 | 請要求較大的目標大小，或先裁切圖片。 |
| `TOO_MANY_PAGES` | 400 | OCR 被要求處理的頁數超過單一工作可處理的數量。 | 請以頁面範圍選擇較少的頁面。 |
| `OCR_OUTPUT_TOO_LARGE` | 500 | 對多頁 TIFF 執行 OCR 時，各頁讀出的文字超過 1,000,000 位元組，超出單一結果可儲存的大小。 | 請將 TIFF 拆分為較小的檔案，並對每個檔案分別執行 OCR。 |
| `OCR_QUEUE_FAILED` | 503 | 伺服器無法將 OCR 任務加入佇列，通常是因為無法連線到 Redis 或佇列服務。 | 請稍後再試。若問題持續，請檢查 Redis 是否正在執行且可連線。 |
| `METADATA_DAMAGED` | 400 | 編輯中繼資料發現圖片現有的 EXIF 資料已損毀，因此無法安全地改寫。 | 請先以移除圖片中繼資料清除中繼資料，然後再編輯。 |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML 或 Markdown 轉 PDF 發現對網路上圖片、樣式表或字型的參照，而伺服器不會擷取這些資源。 | 請將資源嵌入檔案中（例如使用 `data:` URI），然後重試。 |

## PDF 編輯器 {#pdf-editor-codes}

這些代碼來自 `/api/v1/tools/pdf/edit-pdf` 底下的 edit-pdf 路由。

| `code` | 狀態 | 意義 | 處理方式 |
|--------|------|------|----------|
| `SESSION_NOT_FOUND` | 404 | 編輯工作階段不存在、已過期，或屬於其他使用者。 | 重新開啟 PDF 以開始新的工作階段。 |
| `SESSION_LIMIT` | 429 | 您已達到可開啟的編輯器工作階段數量上限。 | 以 `DELETE /session/:id` 關閉一個工作階段，然後重試。 |
| `NO_SOURCE` | 400 | 沒有工作階段的儲存請求未附帶 PDF 檔案。 | 將 PDF 作為 `file` 部分傳送，或傳入 `sessionId`。 |
| `INVALID_RANGE` | 400 | 檢視請求的 `from` 與 `to` 頁面範圍無效。`details` 欄位會說明原因。 | 傳送文件範圍內的區間，每次最多 20 頁。 |
| `INVALID_OPS` | 400 | 編輯文件缺漏，或不符合結構描述。`details` 欄位會指出問題。 | 傳送符合結構描述的編輯文件。 |
| `OPS_TOO_LARGE` | 413 | 編輯文件超過大小限制（`PDF_EDITOR_MAX_OPS_MB`）。 | 減少編輯項目，或請管理員調高限制。 |
| `OPS_MISSING` | 400 | 此次儲存所用的編輯文件在工作執行前已被移除。 | 重新進行編輯並儲存。 |
| `TOO_MANY_OBJECTS` | 400 | 編輯包含的物件數量超過伺服器允許的上限。 | 將工作分成多次儲存，或請管理員調高限制。 |
| `ASSET_KIND_REQUIRED` | 400 | 資源上傳在 `kind` 欄位之前就傳送了檔案。 | 請在檔案部分之前傳送 `kind`。 |
| `INVALID_ASSET_KIND` | 400 | `kind` 不是可接受的資源種類之一。 | 請使用 `error` 文字中列出的種類。 |
| `INVALID_ASSET` | 400 | 上傳的資源是空的、不是有效的 PNG 或 JPEG 圖片，或憑證不是 `.p12` 或 `.pfx` 檔案。 | 請上傳類型正確的有效檔案。 |
| `ASSET_TOO_LARGE` | 413 | 憑證檔案超過 100 KB。 | 請上傳較小的 `.p12` 或 `.pfx` 檔案。 |
| `TOO_MANY_ASSETS` | 413 | 工作階段已存放了上限數量的上傳檔案。 | 開始新的工作階段，或移除不再需要的資源。 |
| `ASSET_MISSING` | 400 | 編輯使用了不在此工作階段中的上傳檔案，或該檔案在工作執行前已被移除。 | 重新上傳檔案，然後儲存。 |
| `ASSET_NOT_FOUND` | 404 | 您要求檢視的插入 PDF 不在此工作階段中。 | 以 `POST /session/:id/assets` 重新上傳，然後重試。 |

## 檔案 {#file-codes}

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | 儲存到檔案或還原已刪除的檔案會超出使用者的儲存空間配額。 | 請刪除檔案，或請管理員提供更多空間。 |
| `INVALID_STORED_NAME` | 400 | 伺服器拒絕了儲存的檔案名稱。 | 請重新上傳檔案。 |

## 遠端來源 {#remote-source-codes}

`/api/v1/remote-sources` 路由用來瀏覽管理員設定的 Nextcloud、WebDAV 或 S3 儲存空間，並從中取得檔案。超過 `MAX_UPLOAD_SIZE_MB` 的檔案會回傳狀態 413 的 `PAYLOAD_TOO_LARGE`。在沒有 `s3_storage` 授權功能的執行個體上瀏覽 S3 來源會回傳 `ENTERPRISE_REQUIRED`。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | 路徑不是來源底下的一般相對路徑，例如包含 `..`、反斜線或控制字元，或在應為資料夾的位置指向了檔案。分頁游標也可能格式不正確。 | 傳送從瀏覽回應取得的路徑，請勿修改。 |
| `REMOTE_NOT_FOUND` | 404 | 此執行個體上未設定該來源，或其中不存在該資料夾或檔案。 | 重新列出來源，然後再次瀏覽到該檔案。 |
| `REMOTE_UPSTREAM_ERROR` | 502 | 遠端儲存空間拒絕了請求、拒絕了已設定的憑證、重新導向到設定資料夾之外，或回傳了伺服器無法讀取的清單。 | 請重試。若持續失敗，由管理員檢查伺服器環境中的來源 URL 與憑證。 |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | 遠端儲存空間未在時限內回應。 | 稍候片刻後重試。 |

## 儲存空間 {#storage-codes}

當伺服器無法儲存上傳內容或結果時，工具或上傳路由會傳回 503。`code` 指出儲存狀況。503 也可能帶有 `ENGINE_UNAVAILABLE`，請見[功能與 AI 套件](#feature-codes)。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | 已儲存的上傳內容與結果已達到 `MAX_WORKSPACE_SIZE_GB`。它們會計入上限，直到在 `FILE_MAX_AGE_HOURS` 之後過期，因此完成工作不會歸還空間。 | 刪除已儲存的檔案，或請管理員提高 `MAX_WORKSPACE_SIZE_GB`。設為 `0` 可取消上限。 |
| `disk-free-floor` | 503 | 伺服器磁碟的可用空間低於下限，因此會在嘗試寫入之前拒絕新的寫入。 | 在伺服器的儲存磁碟區上釋出空間，然後重試。 |
| `storage-full` | 503 | 本機寫入失敗，因為儲存空間回報已滿：`ENOSPC` 或 `EDQUOT`。 | 在伺服器的儲存磁碟區上釋出空間，然後重試。 |
| `storage-not-writable` | 503 | 本機寫入失敗，因為儲存空間為唯讀，或伺服器無權在其中寫入：`EROFS`、`EACCES` 或 `EPERM`。 | 請管理員修正磁碟區的掛載或權限，然後重試。 |
| `storage-write-failed` | 503 | 另一次本機寫入失敗，例如逾時或不屬於上述任何狀況的錯誤。 | 重試。若持續失敗，管理員會檢查儲存磁碟區。 |
| `storage-unavailable` | 503 | 無法連線到儲存服務。本機檔案系統傳回 I/O 錯誤，或 S3 端點沒有回應。 | 稍候片刻再重試。若持續失敗，管理員會檢查 S3 端點與認證資訊。 |

## 管線與批次 {#pipeline-codes}

管線與批次請求，對於每個需要套件的步驟，會回傳上述的功能代碼。已在使用中的工作 ID 會回傳 `CONFLICT`，狀態碼為 409。請傳送新的工作 ID。

批次作業完成後，若在封裝時找不到某個已處理的檔案，finalize 作業就會失敗，且不會產生 ZIP。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | 封裝批次作業之前，某個已處理的檔案不見了，通常是因為它在批次作業仍在執行時被刪除。 | 重新執行該批次作業。 |

## 設定 {#settings-codes}

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | 該金鑰不是已知的設定。 | 請檢查金鑰名稱。 |
| `READONLY_SETTING` | 400 | 此設定無法透過 API 變更。 | 請透過環境變數或管理介面變更。 |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | 新的值與其他設定衝突。內容會在 `setting` 中指出該設定，並在 `validationErrors` 中列出問題。 | 請修正所列出的設定，然後重試。 |
| `SETTING_DECRYPTION_FAILED` | 500 | 儲存的設定無法解密。 | 需由營運人員處理，與 `DECRYPTION_FAILED` 相同。 |

對於設定上的 `VALIDATION_ERROR`，`details` 會包含結構描述的問題。

## 企業版 {#enterprise-codes}

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | 此設定或政策需要企業授權，例如 SSO 強制執行或 MFA 政策。 | 請使用有授權的執行個體，或保持該設定關閉。 |
| `ENTERPRISE_REQUIRED` | 403 | 此端點需要此執行個體未獲授權的企業版授權功能。`error` 訊息會指出是哪個功能。 | 在已授權的執行個體上啟用該功能，或改用你的授權涵蓋的端點。 |
| `IP_NOT_ALLOWED` | 403 | 請求的 IP 位址不在允許清單中。 | 請從允許的網路連線。 |
| `INVALID_CIDR` | 400 | 允許清單中的項目不是有效的 CIDR。訊息會列出無效的項目。 | 請修正這些項目後再儲存。 |
| `SELF_LOCKOUT` | 400 | 儲存允許清單會封鎖呼叫者目前的 IP。 | 請先將您目前的 IP 加入清單。 |

GDPR 清除路由在使用者或團隊處於法律保全狀態時，會回傳一般的 `CONFLICT`，狀態碼為 409。

## 桌面應用程式 {#desktop-codes}

只有桌面應用程式的執行環境會回傳這些代碼。它只為自己的視窗提供服務，因此除健康檢查外，其他任何用戶端的請求都會收到其中之一。

| `code` | 狀態碼 | 說明 | 處理方式 |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | `Host` 標頭不是視窗自身的來源，即應用程式連接埠上的 `127.0.0.1` 或 `localhost`。DNS rebinding 頁面會收到此代碼。 | 請使用應用程式的視窗。 |
| `DESKTOP_TOKEN_REQUIRED` | 401 | 請求沒有本次啟動的工作階段 Cookie。每次啟動都會產生新的權杖，因此先前啟動留下的 Cookie 同樣會失敗。 | 請使用應用程式的視窗，它會在每次啟動時重新登入。 |
| `DESKTOP_TOKEN_INVALID` | 403 | 視窗的登入連結攜帶的權杖有誤或缺漏。 | 請重新啟動應用程式。 |

## 用戶端不會收到的代碼 {#internal-codes}

這些代碼存在於伺服器原始碼中，用於日誌、遙測或 Fastify 本身的錯誤。用戶端不會在回應內容或工作資料列中收到它們，因此請勿依據它們撰寫用戶端邏輯。

| `code` | 去向 |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | 由警示評估器回報至錯誤追蹤。警示 webhook 的驗證標頭無法解密。 |
| `SIEM_DECRYPTION_FAILED` | 由 SIEM 轉送回報至錯誤追蹤。SIEM 的驗證標頭無法解密。 |
| `WEBHOOK_DECRYPTION_FAILED` | 回報至錯誤追蹤。遇到同樣失敗的請求會回應 `DECRYPTION_FAILED`。 |
| `STAGED_DISCARD_FAILED` | 當暫存的上傳檔案無法移除時，回報至錯誤追蹤。 |
| `RETENTION_DEADLINE_BACKFILLED` | 當儲存空間 TTL 清理作業為已完成工作補上缺少的團隊保留期限時，回報至錯誤追蹤。該工作的檔案之後會依團隊的保留設定處理。 |
| `USERNAME_RACE_EXHAUSTED` | 當 SSO 自動建立在每次重試都輸掉使用者名稱競爭時引發。登入頁面會改為顯示錯誤。 |
| `ERR_OUT_OF_RANGE` | 物件儲存讀取器遇到無效的位元組範圍時擲回。 |
| `ETIMEDOUT` | 設定在 GDPR 匯出的逾時錯誤上。匯出會失敗，並可再次要求。 |
| `FST_REQ_FILE_TOO_LARGE` | Fastify 對超過上限的上傳所使用的代碼。用戶端會得到帶有 `PAYLOAD_TOO_LARGE` 的 413，或該路由自己的 413 訊息。 |
| `TARGET_SIZE_EXCEEDED` | 目標大小壓縮未達目標時擲回。該錯誤沒有狀態碼或代碼，因此用戶端會得到一般的失敗。 |
| `OCR_CACHE_PERMISSIONS` | 當 AI 資料磁碟區使 OCR 執行環境快取可被任何人寫入時，作為營運故障回報至錯誤追蹤。安裝工作會失敗，並附上指出儲存空間問題的訊息。 |
| `OCR_RUNTIME_UNREACHABLE` | 當伺服器始終無法連線到 huggingface.co 以下載 OCR 執行環境時，作為營運故障回報至錯誤追蹤。安裝工作會失敗，並附上關於網路存取、`HTTPS_PROXY`、`HF_ENDPOINT` 與離線匯入的訊息。 |
