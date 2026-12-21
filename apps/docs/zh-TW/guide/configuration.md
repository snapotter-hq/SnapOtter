---
description: "SnapOtter 所有環境變數及其預設值。可設定驗證、儲存空間、AI 模型、分析等項目。"
i18n_source_hash: 512c56d91e2d
i18n_provenance: human
i18n_output_hash: ea8474b1a7a6
i18n_hash_version: 2
---

# 設定 {#configuration}

所有設定皆透過環境變數完成。每個變數都有合理的預設值，因此不設定任何變數，SnapOtter 也能開箱即用。

## 環境變數 {#environment-variables}

### 伺服器 {#server}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `PORT` | `1349` | 伺服器監聽的連接埠。 |
| `HOST` | `0.0.0.0` | 伺服器監聽的 IP 位址。在橋接網路上（`docker run` 與 Compose 的預設網路），請保留 `0.0.0.0`（或 `::`），否則已發佈的連接埠將無法運作。在原生安裝或使用主機網路的容器中，`127.0.0.1` 可讓 API 不對網路開放；若需遠端存取，請在前端設置反向代理。[內嵌模式](#embedded-mode)僅適用於 `0.0.0.0`、`::` 或 `127.0.0.1`，因為其啟動檢查會呼叫 `127.0.0.1`。若使用其他任何位址（包括 `::1`），容器永遠不會被視為已啟動，之後若發生當機，容器會停止，而不是重新啟動伺服器。任何不是 IP 位址的值（包括 `localhost`）都會讓伺服器在啟動時停止。 |
| `BASE_PATH` | （空） | 對外公開的部署路徑，例如 `/snapotter`。留空或設為 `/` 時，於網域根路徑提供服務。於執行階段套用，無需重新建置映像檔。 |
| `RATE_LIMIT_PER_MIN` | `1000` | 每個 IP 每分鐘的請求數上限。設為 0 可停用速率限制。 |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | 每個 IP 每分鐘對 API 金鑰管理端點（列出、建立、撤銷）的請求數上限。用於工具呼叫的金鑰不受影響。設為 `0` 表示無限制。 |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | 每個 IP 每分鐘對 `/api/v1/tools/{section}/{toolId}/batch` 的最大批次請求數。一個批次會攜帶多個檔案，因此有各自的上限。設為 `0` 表示無限制。 |
| `CORS_ORIGIN` | （空） | 以逗號分隔的 CORS 允許來源，留空則僅允許同源。 |
| `LOG_LEVEL` | `info` | 日誌詳細程度。可選值：`fatal`、`error`、`warn`、`info`、`debug`、`trace`。 |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | 哪些對等端可透過 `X-Forwarded-For` 設定用戶端 IP。預設值只信任私有網路中的對等端，因此位於 Docker 網路或區域網路的反向代理會被信任，而公開用戶端偽造的標頭則不會。只有在您掌控的代理伺服器位於公開位址前端時，才設定 `true`。 |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | 設為 `off` 可讓新的執行個體在關閉「匿名產品分析」的狀態下啟動，因此從首次啟動起就不傳送任何資料。它只會在尚未有人做出選擇時填入此設定。一旦設定已儲存（無論是由管理員或由此變數儲存），變更此變數都不再有任何作用；管理員仍可在「設定 > 系統 > 隱私權」中重新開啟分析。 |

### 驗證 {#authentication}

下列這些布林值只接受 `true` 與 `false`，但 `AUTH_ENABLED` 也接受 `optional`, `sso`。其他任何值，包括 `1`、`yes` 或 `on`，都會驗證失敗，伺服器在開始監聽之前就會結束。

| 變數 | 預設值 | 說明 |
|---|---|---|
| `AUTH_ENABLED` | `true` | 是否要求登入。設為 `false` 時完全不使用帳號執行。訪客隨後以設定的匿名角色執行，預設為 admin，因此請僅在受信任的網路中使用此預設值。設為 `optional` 時應用程式無需登入即可使用，同時頂部列的登入項目仍允許管理員登入與登出。請搭配受限的 `ANONYMOUS_ROLE`（例如 user），以免匿名訪客變更執行個體設定。  設為 `sso` 可關閉本機密碼登入，並把登入頁直接交給已設定的 OIDC 或 SAML 提供者；需要將 `OIDC_ENABLED` 或 `SAML_ENABLED` 設為 true，而下方限時的緊急存取變數是提供者故障時唯一的返回方式。 |
| `SSO_BREAK_GLASS_UNTIL` | (空) | `AUTH_ENABLED=sso` 的復原視窗。設為帶時區的未來 ISO 8601 時間戳（例如 `2026-12-31T18:00:00Z`），管理員帳號即可在該時刻之前透過 `/login?local=1` 使用本機密碼登入。非管理員帳號仍被封鎖。視窗會自行到期，修改需要重新啟動，並會在啟動時與每次使用時記錄警告，因此不會變成無聲的永久繞過。提供者恢復後請留空。 |
| `ANONYMOUS_ROLE` | `admin` | 關閉驗證時授予合成匿名使用者的角色。預設值 `admin` 保留對每個要求的完整存取權，即原有行為。像 `user` 這樣的受限角色可以執行工具，但無法變更執行個體設定或管理使用者。免登入執行個體是單一共享使用者，因此共用檔案庫、已儲存的管線、排程、API 金鑰、作業歷史與作業取消都會被保留。偏好設定仍是共享的一列。需要已儲存的管線、排程、API 金鑰、作業歷史或作業取消的人應啟用驗證。該角色必須存在並保留 `tools:use` 與 `files:own`，否則訪客無法執行任何內容。 |
| `DEFAULT_USERNAME` | `admin` | 初始管理員帳號的使用者名稱。僅在首次執行時使用。 |
| `DEFAULT_PASSWORD` | `admin` | 初始管理員帳號的密碼。首次登入後請立即變更。 |
| `MAX_USERS` | `0`（無限制） | 已註冊使用者帳號的數量上限。設為 0 表示無限制。 |
| `SESSION_DURATION_HOURS` | `168` | 登入工作階段的有效時間，單位為小時（預設為 7 天）。 |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | 設為 `true` 可略過首次登入時強制變更密碼的提示。 |
| `LOGIN_ATTEMPT_LIMIT` | `30` | 每個 IP 每分鐘的登入請求數上限。超出後的嘗試會收到 `429`，直到這一分鐘結束。同一使用者名稱的反覆失敗通常會先觸發 `LOGIN_THROTTLE_MAX_FAILURES`。管理員可以在 Settings > System 中覆寫它。設為 `0` 表示無限制。從原始碼建置則從 10 開始。 |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | 一個使用者名稱在 `LOGIN_THROTTLE_WINDOW_S` 內允許的密碼登入失敗次數，超過後該使用者名稱的後續嘗試會收到 `429`，不論來自哪個 IP。隨著最早的失敗紀錄移出視窗，它們會重新被放行。設為 0 可關閉該限制。 |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | 該視窗的長度，單位為秒。必須至少為 1；設為 0 時伺服器會拒絕啟動。 |

### 儲存空間 {#storage}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` 或 `s3`。S3 與 MinIO 需要具備 s3_storage 功能的授權，並設定下方的 `S3_*` 變數。 |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | PostgreSQL 連線字串，也是處理每個請求所用的連線。在 2.3.0 及更新版本中，同時設定 `DATABASE_MIGRATION_URL` 後，此連線會成為最小權限的執行階段角色，僅擁有應用程式資料表的 DML 權限，別無其他。Compose 堆疊會將它指向 `postgres` 服務；保持未設定即可啟動容器內的 PostgreSQL；`REDIS_URL` 會另外決定 Redis。若要透過 unix socket 連線，請在 `host` 中指定 socket 目錄，例如 `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`，並將該目錄掛載到容器中。 |
| `DATABASE_MIGRATION_URL` | （空） | 特權連線，僅在啟動期間用於執行遷移並授權給執行階段角色，在處理第一個請求之前即關閉。若留空，SnapOtter 會以單一角色執行，由 `DATABASE_URL` 同時負責這兩項工作。請參閱[最小權限角色](/zh-TW/guide/database#least-privilege-roles)。 |
| `REDIS_URL` | `redis://localhost:6379` | Redis 連線字串（供 BullMQ 工作佇列使用）。Compose 會將它指向 `redis` 服務。若要使用 unix socket，請使用 `unix:///run/redis/redis.sock?db=5`（若 Redis 需要密碼，請加上 `&password=...`），並將 socket 掛載到容器中。 |
| `WORKSPACE_PATH` | `./tmp/workspace` | 處理期間存放暫存檔案的目錄，會自動清理。映像檔將其設為 `/tmp/workspace`。 |
| `FILES_STORAGE_PATH` | `./data/files` | 存放持久性使用者檔案（上傳的圖片、儲存的結果）的目錄。映像檔將其設為 `/data/files`。 |
| `MAX_STORAGE_PER_USER_MB` | `5000` | 每位使用者在檔案庫中可保留內容的上限，單位為 MB。超過上限的儲存會被拒絕，並提示已用量與上限。為使用者設定的配額會覆寫該值。設為 0 表示無限制。 |

### S3 物件儲存 {#s3-object-storage}

僅在 `STORAGE_MODE=s3` 時才會讀取。三個必要變數中只要缺少任何一個，啟動就會失敗，並指出您遺漏的變數名稱。

| 變數 | 預設值 | 說明 |
|---|---|---|
| `S3_BUCKET` | （空） | 存放上傳檔案與輸出結果的儲存貯體。必填。 |
| `S3_ACCESS_KEY_ID` | （空） | 存取金鑰。必填。在容器中，您也可以改用 `S3_ACCESS_KEY_ID_FILE` 掛載。 |
| `S3_SECRET_ACCESS_KEY` | （空） | 密鑰。必填。檔案慣例相同：`S3_SECRET_ACCESS_KEY_FILE`。 |
| `S3_REGION` | `us-east-1` | 儲存貯體所在區域。 |
| `S3_ENDPOINT` | （空） | MinIO、R2、Backblaze 及其他相容 S3 儲存服務的自訂端點。留空表示使用 AWS。 |
| `S3_FORCE_PATH_STYLE` | `false` | 設為 `true` 以支援 MinIO，以及其他需要 `endpoint/bucket/key` 而非虛擬主機定址的服務。 |
| `S3_PREFIX` | （空） | 金鑰前綴，讓同一個儲存貯體可容納多個執行個體。 |

### 靜態資料加密 {#encryption-at-rest}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | （空） | 64 個十六進位字元（32 位元組）。用於加密儲存在資料庫中的敏感設定。凡不是 64 個十六進位字元的值，都會在啟動時被拒絕。 |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | （空） | 您正要汰換的舊金鑰，格式相同。輪替期間請同時設定兩者，讓既有資料列仍可解密，完成後再移除此項。 |

### 內嵌模式 {#embedded-mode}

若在未設定 `DATABASE_URL` 與 `REDIS_URL` 的情況下執行映像檔，它會在容器內自行啟動 PostgreSQL 17 與 Redis，僅綁定於回送位址，所有資料都存放在 `/data` 磁碟區。每個服務各自遵循對應的變數：將 `DATABASE_URL` 指向託管 PostgreSQL 並保持 `REDIS_URL` 未設定，就只讓 Redis 留在容器內，反之亦然。這正是持久卷使用 SMB 掛載的平台所需要的形態，例如 Azure Container Apps：PostgreSQL 無法把資料目錄放在那裡，而 Redis 沒有這個限制。啟動時會拒絕位於 SMB/CIFS 上的資料目錄，並在錯誤中指出 `DATABASE_URL`。這恢復了單一指令 `docker run` 的使用體驗，適合快速入門、家用實驗室，以及從 1.x 升級。這只是方便的途徑，並非正式環境的部署方式：正式環境請執行三個容器的 Compose 堆疊，使用獨立的 PostgreSQL 與 Redis。內嵌模式需要以 root 身分執行容器，與任意 UID 的執行環境（OpenShift、Kubernetes `runAsNonRoot`）不相容；這些環境請使用 Compose。

| 變數 | 預設值 | 說明 |
|---|---|---|
| `EMBEDDED` | `auto` | 啟動 URL 未設定的那個容器內資料庫：兩個都不設定就都啟動，只設定一個則另一個服務仍在這裡執行。設為 `0` 可停用（此時若未設定外部的 `DATABASE_URL`/`REDIS_URL`，應用程式會立即失敗，而不是默默啟動容器內的資料庫）。 |
| `REDIS_MAXMEMORY` | `512mb` | 內嵌 Redis 的記憶體上限（僅限內嵌模式）。在記憶體受限的主機（例如 Raspberry Pi）上可調低此值。 |
| `EMBEDDED_PG_PORT` | `5432` | 內嵌 PostgreSQL 的回送連接埠（僅限內嵌模式）。只有在容器共用的網路中 5432 已被占用時才需要變更，例如 `--network host`。它必須與 `EMBEDDED_REDIS_PORT` 不同，且大於 1023，因為 PostgreSQL 以非特權使用者身分執行，無法在主機網路上綁定特權連接埠。 |
| `EMBEDDED_REDIS_PORT` | `6379` | 同上，適用於內嵌 Redis，它同樣以非特權使用者身分執行。 |
| `EMBEDDED_DB_PASSWORDS` | （空） | 設為 `1` 可在下次啟動時為內嵌 PostgreSQL 角色與 Redis 產生隨機密碼，並儲存在 `/data/.embedded-db-secrets` 中。此後透過 TCP 登入就需要這些密碼。在由 2.3.0 或更新版本首次建立的磁碟區上，PostgreSQL 超級使用者完全無法透過 TCP 登入；在較舊的磁碟區上，資料庫擁有者就是超級使用者，而保護它的正是其密碼。只要有其他程式共用容器的網路（例如使用 `--network host` 時），就請使用此設定。對該磁碟區而言，它會一直保持啟用：即使您取消設定此變數，每次啟動仍會使用這些密碼；刪除 `/data/.embedded-db-secrets` 只會讓您取得新密碼，或在變數未設定時導致啟動失敗。若容器因其中某個檔案損毀而無法啟動，請使用 `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` 刪除該檔案，然後再次啟動容器；下次啟動會產生新的檔案。此變數接受 `1`、`0` 或空值，任何其他值都會讓啟動中止。 |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | 啟動時等待內嵌 Redis 回應 `PING` 的秒數，逾時即放棄。逾時後容器會停止並記錄原因，而不會卡住。為 1 到 999999 的整數秒；沒有無限制的值，因為無限期等待正是此上限要防止的失敗情況。只有在速度較慢的主機觸發逾時時才需要調高。 |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | 同上，適用於內嵌 PostgreSQL。計時從首次啟動的 `initdb` 完成後開始，因此涵蓋的是伺服器啟動與當機復原，而非初始資料庫的建立。 |

從 1.x 升級：將舊的 `snapotter.db` 放在磁碟區中的 `/data/snapotter.db`，內嵌模式會在首次啟動時將其匯入內嵌 PostgreSQL。匯入只會執行一次；之後的啟動會略過。

遙測說明：內嵌模式與其他設定一樣，沿用映像檔的分析預設值。已發佈的映像檔預設開啟分析；若要停用，請使用 `--build-arg SNAPOTTER_ANALYTICS=off` 建置、在首次啟動前設定 `SNAPOTTER_ANALYTICS_DEFAULT=off`，或使用應用程式內管理員的選擇退出功能。

### 處理限制 {#processing-limits}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0`（無限制） | 每次上傳的檔案大小上限，單位為 MB。設為 0 表示無限制。已發佈的映像檔預設為 `0`；從原始碼建置則從 100 開始。 |
| `MAX_BATCH_SIZE` | `0`（無限制） | 單一批次請求中的檔案數量上限。設為 0 表示無限制。已發佈的映像檔預設為 `0`；從原始碼建置則從 100 開始。 |
| `MAX_URLS_PER_REQUEST` | `50` | 單次 URL 匯入請求（`/api/v1/fetch-urls`）可擷取的最大 URL 數量。超過上限的請求會收到指出上限的 `400`。設為 0 表示無限制。 |
| `AUDIT_LOG_MAX_LIMIT` | `100` | `GET /api/v1/audit-log` 接受的最大頁面大小。超過該值的請求會收到註明上限的 `400`。若要批次匯出可調高此值，或設為 0 表示不限。 |
| `CONCURRENT_JOBS` | `0`（自動） | 並行執行的批次工作數量。設為 0 會依可用的 CPU 核心數自動偵測。 |
| `MAX_MEGAPIXELS` | `0`（應用程式不設限） | 允許的最大圖片解析度，單位為百萬像素。設為 0 可移除 SnapOtter 自身的限制。圖片解碼器仍會拒絕超過約 268 MP（16383 x 16383 像素）的圖片，因此設定高於 268 的值不會有額外效果。 |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | 圖片 OCR 接受的最大圖片尺寸（像素）。更大的上傳會在任務排隊前收到 `400`，錯誤訊息會說明上限和圖片尺寸。設為 0 可移除 OCR 專用上限；圖片解碼器仍會拒絕超過約 268 MP 的圖片。 |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Object Eraser 進行修復時接受的最大圖片或遮罩尺寸（像素）。更大的上傳會在任務排隊前收到帶有 `IMAGE_TOO_LARGE` 的 `400`，排隊中超過上限的任務會被 worker 拒絕。設為 0 可移除修復專用上限；圖片解碼器仍會拒絕超過約 268 MP 的圖片。 |
| `MAX_OCR_PDF_PAGES` | `50` | PDF OCR 請求最多可選取的頁數。超過此限制的選擇會收到標明限制的 `400`。設為 0 可取消頁數限制；輸出位元組上限與作業期限仍然適用。 |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Most pages the PDF editor opens or saves. A larger document gets a `413`. Set to 0 for no page limit. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Most edit objects (text boxes, annotations, redactions and so on) one PDF editor save may carry. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Largest file, in MB, you can add to a PDF editor session: an image, a PDF to insert, or an attachment. Certificates for signing are always capped at 100 KB. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Largest edit document, in MB, one PDF editor save may send. A larger one gets a `413`. At least 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Most PDF editor sessions one user can hold open at once. Opening another gets a `429` until one is closed or expires. With auth off, the cap applies to everyone together. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Most files (images, PDFs, attachments, certificates) one PDF editor session can hold. Set to 0 for no limit. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | How long an idle PDF editor session keeps its uploaded copy and added files. Each action in the editor extends it. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Colon-separated directories the PDF editor searches for its Noto fonts. A font that isn't installed falls back to the closest standard font and the editor warns about it. |
| `MAX_CPU_UPSCALE_MP` | `4` | 在沒有 GPU 的主機上，AI 放大接受的最大輸入，單位為百萬像素。放大後的輸出也被限制在該值的 16 倍以內（預設 64 MP），因此較高的放大倍率會進一步降低輸入上限。較大的圖片會先縮小到合適尺寸再放大；如果縮小後結果不會比原圖更大，則該請求會被拒絕。Lanczos 會略過輸入上限，但不會略過輸出上限。設為 0 表示不設上限，這需要大量記憶體：RealESRGAN 內部一律會建立一個 4x 緩衝區。 |
| `MAX_WORKSPACE_SIZE_GB` | `0`（無限制） | 工作區中上傳檔案與已儲存結果的總大小上限，單位為 GB。超過後，上傳與工具請求會收到 503，直到檔案在 `FILE_MAX_AGE_HOURS` 之後過期。設為 0 表示無限制；當磁碟可用空間不足 0.5 GB 時，本機儲存仍會以 503 拒絕寫入。已發佈的映像檔預設為 `0`；從原始碼建置則從 10 開始。 |
| `MAX_WORKER_THREADS` | `0`（自動） | 圖片處理的工作執行緒數量上限。設為 0 會依可用的 CPU 核心數自動偵測。 |
| `PROCESSING_TIMEOUT_S` | `0`（不設限） | 每次呼叫執行 AI 工具的 Python sidecar 時的逾時時間，單位為秒。設為 0 表示不逾時。它不會限制圖片、PDF 或媒體工作；這些由 `JOB_TIMEOUT_FAST_S` 與 `JOB_TIMEOUT_LONG_S` 負責。 |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Python AI sidecar 與精準 OCR 執行階段閒置多少秒後會結束並釋放記憶體（暖機後分別約 1.3 GB 與 0.7 GB）。文件工具所用的 Python 程序採用相同的時間窗。各程序都會在下一個請求時重新啟動，因此閒置結束後的第一次呼叫需要負擔數秒的函式庫啟動成本。設為 0 可讓它們持續執行。預設值與 `AI_SESSION_IDLE_TIMEOUT` 相同，因此已載入的模型不會早於該設定所指定的時間被卸除。若您調高 `AI_SESSION_IDLE_TIMEOUT`，請將此值調高至相同數值。 |
| `AI_SESSION_IDLE_TIMEOUT` | `0`（自動） | 已載入的 AI 模型在最後一次使用後保留在 sidecar 快取中的秒數。自動值為 600。由 Python sidecar 讀取，該 sidecar 在 `AI_SIDECAR_IDLE_TIMEOUT` 之後結束時也會捨棄所有快取的模型。 |
| `AI_SESSION_CACHE_BYTES` | `0`（自動） | 已快取 AI 模型的記憶體預算，單位為位元組。自動值為 GPU 記憶體的 40%，在僅有 CPU 的主機上則完全不快取。在 CPU 主機上設定它可將模型快取在記憶體中；在 GPU 主機上設為 1 可關閉快取。由 Python sidecar 讀取。 |
| `MAX_AI_JOBS_PER_USER` | `5` | 一位使用者可同時排隊或執行的單檔 AI 工作數。超出的請求會收到 `429`，直到有一個工作完成。AI 池一次只執行一個工作，因此該限制可避免單一使用者獨佔它。批次與管線中的 AI 執行不計入。設為 0 表示無限制。 |
| `JOB_TIMEOUT_FAST_S` | `120` | 快速工作池（圖片與文件工具）中單一工作的期限，單位為秒。執行時間超過期限的工作會以逾時錯誤失敗。設為 0 表示無限制。 |
| `JOB_TIMEOUT_LONG_S` | `7200` | 長時工作池（AI 與媒體工具，以及任何標示為長時間執行的工具）中單一工作的期限，單位為秒。設為 0 表示無限制。平衡與最佳 PDF OCR 會依頁數自行延長期限（每頁 2 分鐘與 5 分鐘），最長 6 小時，因此大型 PDF 不需要調高此值。 |
| `SYNC_WAIT_MS` | `8000` | 工具請求等候其工作的時間，單位為毫秒；超過此時間後，API 會停止等候並回傳 `202` 及可透過 SSE 追蹤的工作 ID。這不會停止該工作。設為 0 則無論工作耗時多久都會一直等候。 |
| `MAX_PIPELINE_STEPS` | `20` | 管線中的步驟數量上限。設為 0 表示無限制。 |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | 管線步驟可請求的最大輸出，以寬乘高的像素數表示（預設為 8192 x 8192）。設定要求超出該值的步驟會在管線執行前被拒絕。設為 0 表示不設上限。 |
| `MAX_CANVAS_PIXELS` | `0`（無限制） | 輸出圖片的畫布大小上限，單位為像素。設為 0 表示無限制。 |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Resize 工具可輸出的最大尺寸，以寬乘高的像素數表示（預設為 8192 x 8192）。更大的輸出會收到標明上限的 `400`。設為 0 表示不限制像素數；單邊 16383 的上限仍然生效，所以 0 最多只能到約 268 MP。執行管線時還會檢查 `MAX_PIPELINE_STEP_PIXELS`，因此當某個步驟要求更大尺寸時，請同時提高兩者。 |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | 內容感知縮放作為輸入或輸出接受的最大寬度乘以高度（像素，預設 25 MP）。更大的輸入或目標會收到一個 `400`，其中寫明設定的上限。接縫裁剪比一般縮放昂貴得多，因此此值低於 `MAX_RESIZE_OUTPUT_PIXELS`。設為 0 表示不限制像素；每邊 16383 的上限和 2 倍放大上限仍然適用。 |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | 每來源百萬像素為內容感知縮放逾時增加的秒數，最低 120 秒。逾時訊息會寫明影像的百萬像素、得到的預算以及此設定。設為 0 表示不限制每張影像的逾時；長工作截止時間（`JOB_TIMEOUT_LONG_S`）仍然適用。 |
| `MAX_SVG_SIZE_MB` | `50` | 清理前可接受的最大 SVG，單位為 MB。`0` 在這裡的行為與前後各列不同：它會完全移除解析前的大小上限，而不是調高上限，因此請保留此項的設定值。 |
| `MAX_LOGO_SIZE_KB` | `2048` | Watermark Image 接受的最大浮水印圖片大小，單位為 KB。較大的檔案會收到 `400`，其中說明了檔案大小與限制。設為 0 表示不限制。 |
| `MAX_SPLIT_GRID` | `100` | Image Split 在每個軸上接受的最大欄數或列數。較大的格線會收到 `400`，其中說明了限制。無論此值為何，單一請求仍限制為 400 個圖塊。設為 0 表示不限制軸數。 |
| `MAX_PDF_PAGES` | `0`（無限制） | PDF 轉圖片時允許的 PDF 頁數上限。設為 0 表示無限制。 |
| `MAX_VIDEO_DURATION_S` | `0`（無限制） | 影片工具接受的最長影片，單位為秒。更長的檔案會在處理前被拒絕，錯誤訊息中會包含時長與上限。設為 0 表示無限制。 |
| `MAX_AUDIO_DURATION_S` | `0`（無限制） | 同上，針對音訊工具。 |
| `STEM_MAX_DURATION_S` | `1200` | 分軌分離接受的最長曲目長度，單位為秒（預設 20 分鐘）。Demucs 會在記憶體中多次保存整首曲目，因此記憶體用量隨長度增加。更長的曲目會收到註明該限制的 `400`。設為 0 表示不限制，請確保容器有足夠的記憶體。 |
| `MAX_VIDEO_BITRATE_KBPS` | `0`（無限制） | 影片工具接受的最高整體位元率，單位為千位元每秒。設為 0 表示無限制。 |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | 倒轉影片接受的最長片段，單位為秒。倒轉濾鏡會在寫出影格之前緩衝整個片段，因此較長的上傳佔用的記憶體遠超其檔案大小。更長的片段會收到 `400`，其中包含片段時長與所設定的上限。設為 0 表示不設倒轉專用上限；`MAX_VIDEO_DURATION_S` 與工作期限仍然有效。 |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | 影片放大接受的最長片段，單位為秒。每一幀都要經過 AI 放大器，因此成本隨片段時長增長。更長的片段會收到 `400`，其中包含片段時長與上限。設為 0 表示不設上限；`MAX_VIDEO_DURATION_S` 與工作期限仍然有效。 |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | 影片放大在單一片段中接受的最大影格數，於解碼後計算。工作執行期間，這些影格會以 PNG 檔案的形式存放在磁碟上。設為 0 表示不設上限。 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 影片放大輸出的最大影格尺寸，以寬乘高計算（預設值約為 4K）。超出此值的放大倍率會收到 `400`。設為 0 表示不設上限。 |
| `PREVIEW_TIMEOUT_S` | `300` | 為影片或音訊檔編碼一個瀏覽器內預覽片段的時間上限，單位為秒。文件預覽改用 `LIBREOFFICE_TIMEOUT_S`。設為 0 表示不設上限。 |
| `LIBREOFFICE_TIMEOUT_S` | `120` | 一次 LibreOffice 轉換（Word、Excel 與 PowerPoint 轉 PDF、文件轉換器以及文件預覽）的時間上限，單位為秒。設為 `0` 表示不設上限。 |
| `GS_TIMEOUT_S` | `120` | Grayscale PDF、PDF/A Convert 與 Compress PDF 轉換 PDF 時一次 Ghostscript 處理的時間上限，單位為秒。設為 `0` 表示不設上限。工作的時間上限同樣適用（Grayscale PDF 與 PDF/A Convert 為 `JOB_TIMEOUT_FAST_S`）。 |
| `GIF_BG_MAX_FRAMES` | `150` | 移除 GIF 背景在一個動畫中接受的最大影格數。更長的動畫會收到 `400`，其中包含影格數。設為 0 表示不限制影格數；另有獨立的像素預算仍然適用。 |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0`（停用） | 下列各輔助處理程序的位址空間上限，單位為 MB：媒體與文件引擎中的 ffmpeg、ffprobe、Ghostscript、qpdf、LibreOffice、pandoc 與 pdfcpu，以及針對圖片的 exiftool、HEIF、JPEG XL 與 JPEG 2000 解碼器和編碼器、RAW 解碼器，以及 ffmpeg 備援解碼器。ImageMagick 不受此限制，因為它有自己的記憶體限制，AI sidecar 同樣不受限。超出上限的處理程序會被終止，而不是把整個容器推向記憶體不足（OOM）終止器。它限制的是虛擬記憶體而不是常駐記憶體，所以請設定得遠高於處理程序實際用量。JPEG XL 編碼器需求最高：一張 24 MP 的圖片需要約 1.8 GB，在 1 GB 時會失敗，而增加執行緒或 CPU 也無法大幅改變這一點。啟用此上限時，HEIF 編碼器會被限制為兩個工作執行緒，使 24 MP 的編碼降到約 0.8 GB，代價是編碼速度較慢。請從 `2048` 開始，並且只有在測試過您最大的檔案之後才調低。設為 0 可關閉此限制，改為依靠容器記憶體上限。 |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | 工具請求可攜帶的 `settings` 欄位大小上限，單位為 KB，以 UTF-8 位元組計算。超過上限的請求會收到 `400`。設為 0 表示無限制。實際的工具設定遠小於 64 KB，因此只有在用戶端傳送異常龐大的設定時才需要調高此值。 |
| `MAX_SUBTITLE_SIZE_MB` | `1` | 燒錄字幕與嵌入字幕接受的最大字幕檔（`.srt`、`.vtt`、`.ass`），單位為 MB。更大的檔案會收到 `400`，其中包含檔案大小與上限。設為 0 表示不設上限。一部長片的字幕檔通常遠小於 1 MB。 |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | 轉換 YAML / JSON 與 XML to CSV 接受的最大輸入，單位為 MB。更大的檔案會收到 `400`，其中包含設定的上限。設為 0 表示不設轉換專用上限；共用上傳上限（`MAX_UPLOAD_SIZE_MB`）仍然適用。 |
| `MAX_CHART_DATA_POINTS` | `100` | Chart Maker 從單一 CSV 或 JSON 輸入中繪製的最大資料點數。更大的輸入會收到 `400`，其中包含設定的上限。設為 0 表示不設上限；SVG 會隨資料點數量增大，因此只提高到伺服器能夠產生 PNG 的程度。 |
| `MAX_METADATA_TAG_LENGTH` | `10000` | 編輯中繼資料寫入單一標籤（演出者、描述、關鍵字等）的最長值，單位為字元。更長的值會收到 `400`，其中包含標籤與上限。設為 0 表示不設上限。如果您儲存較長的說明或描述，請調高它。標籤值還必須能放入 `MAX_SETTINGS_PAYLOAD_KB` 與作業系統的單一引數上限（Linux 上為 128 KB）。 |

### AI 工具 {#ai-tools}

這些變數由 Python sidecar 讀取。請在容器環境中設定（已發佈的 Compose 檔案則寫入 `.env`），然後重新啟動。

| 變數 | 預設值 | 說明 |
|---|---|---|
| `SNAPOTTER_GPU` | （空） | 設為 `0`、`false` 或 `no` 時，即使有 GPU，所有 AI 工具也都在 CPU 上執行。設為其他任何值或留空，則 SnapOtter 會使用它偵測到的 GPU。當小型 GPU 在工作途中記憶體不足，或驅動程式問題導致 GPU 執行失敗時，可使用此變數。它對原生安裝與 LXC 安裝較可能有影響，這兩種安裝現在會在 pip 的 cuDNN wheel 存在時使用 GPU。CPU 執行較慢，`MAX_CPU_UPSCALE_MP` 適用於放大。 |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | 存放 Stable Diffusion 1.5 修補模型（diffusers 版面配置）的資料夾，移除物件在高品質模式下會用到它。`inpaint-hq` 功能套件會把模型放在這裡，因此只有在您把模型存放於其他位置時才需要修改。`MODELS_PATH` 由 SnapOtter 設為資料目錄下的 `ai/models`。 |
| `SD15_INPAINT_STEPS` | `28` | 每次擦除的去噪步數。步數越多，可能增加越多細節，耗時也依比例增加。 |
| `SD15_INPAINT_STRENGTH` | `0.95` | 模型可以在多大程度上重繪被遮罩的區域，範圍 0 到 1。較低的值會保留較多原始像素（該區域先依周圍內容填補，再輕度細化）。較高的值讓模型更自由地重繪，而 `1` 會忽略周圍內容並從雜訊開始繪製，更可能憑空生成新物件。 |
| `SD15_INPAINT_GUIDANCE` | `7.0` | 模型遵循提示詞的強度。值越高，越依字面遵循提示詞；過高的值可能顯得生硬。 |
| `SD15_INPAINT_PROMPT` | （空） | 描述要在被擦除區域繪製什麼內容的文字。擦除時留空效果最好，因為模型會延續周圍的內容。 |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | 描述要避免出現在被擦除區域的內容的文字。預設值會避免在空缺處繪製新物件。 |
| `SD15_INPAINT_SEED` | `0` | 隨機種子。固定種子可使同一張圖片與遮罩每次都以相同方式擦除。變更它可得到不同的結果。 |
| `AI_PRELOAD_BUNDLES` | (空) | 在啟動時安裝這些 AI 功能套件包，無需管理員登入。設為 `all`，或以逗號分隔的 id 清單，取值來自[功能套件包表](/zh-TW/api/ai#feature-bundles)。未知 id 會中止啟動，已安裝的功能套件包在下次啟動時略過。若要在執行中的伺服器上一次性安裝，請在容器內執行 `snapotter-features preload --bundles all`。 |

### 遠端 AI 工作節點 {#remote-ai-worker}

小型伺服器（例如 NAS 或迷你電腦）可以把 AI 推論交給另一台具備 GPU 的機器。那台機器以 AI 工作節點的身分執行 SnapOtter 映像：它透過 HTTP 提供 AI 工具，並在請求之間將已載入的模型保留在記憶體中。它不執行網頁介面、Postgres 或 Redis。檔案只會在工作執行期間離開你的 SnapOtter 伺服器，並會在結果傳回之前從工作節點上刪除。文件工具一律在 SnapOtter 伺服器本身上執行。如果工作節點上裝有適用於相同 SnapOtter 版本的高精度 OCR 執行環境，高精度 OCR 也會在工作節點上執行。

在將工作送往工作節點的 SnapOtter 伺服器上設定：

| 變數 | 預設值 | 說明 |
|---|---|---|
| `AI_REMOTE_URL` | (空) | AI 工作節點的位址，例如 `http://gpu-box.lan:13590`。留空則所有 AI 工具都在本伺服器上執行。只接受不含憑證、查詢字串或片段的 http 與 https URL。已在工作節點上安裝套件組合的 AI 工具，在這裡也會顯示為已安裝，因此不必再於本伺服器上安裝這些套件組合。 |
| `AI_REMOTE_TOKEN` | (空) | 每次請求都會傳送給工作節點的共用密鑰。當 `AI_REMOTE_URL` 指向回送位址以外的位址時必須設定。請使用與工作節點相同的值，例如以 `openssl rand -hex 32` 產生。也可以透過 `AI_REMOTE_TOKEN_FILE` 提供，用於 Docker 與 Kubernetes secret。 |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | 等待工作節點接受連線的時間（毫秒），逾時後該工作便不再使用工作節點。預設值為透過 Wake-on-LAN 從睡眠中喚醒的工作節點保留了足夠時間。 |
| `AI_REMOTE_FALLBACK` | `local` | 工作節點未及時回應時的處理方式。`local` 會在本伺服器已安裝對應套件組合時，於本機執行工作。`none` 會讓工作以 503 錯誤失敗。無論哪種設定，套件組合只安裝在工作節點上的工作，都會在工作節點無法連線期間失敗。 |

在工作節點上設定：

| 變數 | 預設值 | 說明 |
|---|---|---|
| `SNAPOTTER_ROLE` | (空) | 設為 `ai-worker` 時，容器會以 AI 工作節點而非 SnapOtter 應用程式的身分啟動。工作節點會略過資料庫設定，但仍會套用 `PUID` 與 `PGID`，準備好 AI 環境後再啟動工作節點伺服器。設為其他任何值都會讓容器報錯並停止。 |
| `AI_REMOTE_TOKEN` | (空) | 與 SnapOtter 伺服器相同的共用密鑰。由於工作節點會監聽所有網路介面，缺少它時會拒絕啟動。 |
| `AI_REMOTE_PORT` | `13590` | 工作節點監聽的連接埠。 |
| `AI_REMOTE_HOST` | `0.0.0.0` | 工作節點在容器內監聽的位址。設為 `127.0.0.1` 時只接受同一台機器的連線，此時也不再需要權杖。 |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | 工作節點接受的最大請求大小（位元組），包含輸入檔案。更大的請求會收到 413 錯誤。 |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | 允許在 worker 上執行中的請求後面等待的 Accurate OCR 請求數。超過此數時，worker 會在暫存上傳前回傳 `503`，且當 `AI_REMOTE_FALLBACK` 允許時，伺服器會改用自身的執行環境。設為 0 表示佇列無上限。 |
| `AI_PRELOAD_BUNDLES` | (空) | 在工作節點開始接受請求之前安裝這些 AI 功能套件組合，不需要資料庫或管理員登入。設為 `all`，或從[套件組合表](/zh-TW/api/ai#feature-bundles)中選取 ID，以逗號分隔。已安裝的套件組合會被略過。工作節點會略過 `ocr`，因為高精度 OCR 執行環境有自己的安裝程式，此設定不會執行它。 |

若要在具備 NVIDIA GPU 的機器上啟動工作節點，請從你所執行的版本下載 `docker/docker-compose-ai-worker.yml`，在它旁邊的 `.env` 檔案中寫入 `AI_REMOTE_TOKEN` 與 `AI_PRELOAD_BUNDLES`，然後以 `docker compose -f docker-compose-ai-worker.yml up -d` 啟動。接著在 SnapOtter 伺服器上設定 `AI_REMOTE_URL` 與相同的 `AI_REMOTE_TOKEN`，並重新啟動伺服器。工作節點不需權杖即可回應 `GET /livez`，其健康檢查就是使用這個端點。

**工作節點上的高精度 OCR。** 工作節點的 `AI_PRELOAD_BUNDLES` 會略過 `ocr`，因為高精度套件包有自己的簽名安裝程式。請在停止工作節點後，用與工作節點相同版本的 SnapOtter 映像，針對工作節點的資料磁碟區安裝一次：

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

一次性容器在安裝程式執行期間啟動帶內建資料庫的一般應用程式，套件包會留在共用資料磁碟區中。安裝完成後重新啟動工作節點；`/v1/capabilities` 隨後會回報 `ocrRuntime.available: true`。此執行環境與 SnapOtter 版本綁定，因此升級工作節點後請重複此步驟。

工作節點使用未加密的 HTTP 通訊。請將它放在受信任的網路或 VPN 中，或在前面放置支援 TLS 的反向代理，切勿將其連接埠公開到網際網路。

**Wake-on-LAN.** 在工作空檔進入睡眠的工作節點，可以被第一個請求喚醒。請在工作節點的韌體與作業系統中啟用 Wake-on-LAN，並讓路由器或一個小工具在有流量送往工作節點位址時發送魔術封包。SnapOtter 最多會等待 `AI_REMOTE_CONNECT_TIMEOUT_MS` 讓工作節點回應。如果你的機器喚醒需要更久，請調高此值；若希望工作節點睡眠或關機時工作仍能執行，請將 `AI_REMOTE_FALLBACK` 保持為 `local`。

### 引擎 {#engines}

SnapOtter 會在容器內的 `$PATH` 上尋找每個處理用的執行檔，因此除非您掛載自行建置的版本，否則這些變數都保持為空。

| 變數 | 預設值 | 說明 |
|---|---|---|
| `FFMPEG_PATH` | （空） | 影片與音訊工具所使用的 `ffmpeg` 執行檔路徑。 |
| `FFPROBE_PATH` | （空） | `ffprobe` 的路徑，用於在處理媒體檔案之前讀取它們。請指向與 `FFMPEG_PATH` 相同的建置版本。 |
| `QPDF_PATH` | （空） | `qpdf` 的路徑，供 PDF 工具使用，也用於檢查上傳的 PDF。 |
| `SOFFICE_PATH` | （空） | LibreOffice 的 `soffice` 路徑，用於辦公文件轉換。 |
| `PDFCPU_PATH` | （空） | `pdfcpu` 的路徑，部分 PDF 工具會使用。 |
| `GS_PATH` | （空） | Ghostscript 的 `gs` 路徑，供 PDF 工具與 PDF OCR 使用。 |
| `PANDOC_PATH` | （空） | `pandoc` 的路徑，用於文件轉換。 |
| `TESSERACT_PATH` | （空） | `tesseract` 的路徑，供 OCR 工具與 PDF OCR 使用。 |
| `CAIRE_PATH` | （空） | `caire` 的路徑，用於內容感知縮放。 |
| `SNAPOTTER_FONT_FILE` | （空） | 繪製到影片上的文字所使用的字型檔（燒錄字幕、影片浮水印）。留空則使用映像檔找到的第一個字型。 |
| `SNAPOTTER_FONT_FAMILY` | （空） | `SNAPOTTER_FONT_FILE` 的字型家族名稱。留空表示 `Sans`。 |
| `SNAPOTTER_HW_ACCEL` | （空） | 硬體影片編碼器系列，`nvenc` 或 `vaapi`。留空則使用軟體編碼。 |

`SNAPOTTER_HW_ACCEL` 需要內建該編碼器系列的 ffmpeg，而映像檔中的 ffmpeg 兩者皆不具備。使用映像檔自帶的執行檔時，此設定會退回軟體編碼，並在啟動日誌中說明。若要使用它，請掛載您自行建置的 ffmpeg，將 `FFMPEG_PATH` 與 `FFPROBE_PATH` 指向它，並讓容器存取 GPU 裝置。對於 `nvenc`，還要設定 `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`：映像檔只要求 `compute,utility`，而沒有 `video` 時，NVIDIA 執行階段不會掛載編碼函式庫，因此編碼器雖會列出，但每次編碼都會失敗。若路徑覆寫指向不存在或不可執行的檔案，也會在啟動日誌中指出，而所有需要該執行檔的工作都會失敗，直到您修正路徑或取消設定為止。

已發佈的 Compose 檔案會從 `.env` 傳遞所有這些變數，因此在那裡設定即可。

### 清理 {#cleanup}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | 未儲存的處理結果（原始上傳檔案與工具輸出）在自動刪除前的保留時間。您明確儲存到檔案庫的檔案不受影響，會一直保留到您刪除為止。 |
| `CLEANUP_INTERVAL_MINUTES` | `60` | 清理工作的執行頻率。 |
| `JOBS_RETENTION_DAYS` | `30` | 已完成的工作紀錄（完成、失敗或取消）在每 6 小時執行一次的保留清理將其刪除之前保留的天數。管理員可以在 Settings > System 中覆寫它。處於法律保全狀態的使用者與團隊會保留其紀錄。設為 0 可永久保留。 |
| `AUDIT_RETENTION_DAYS` | `0`（永久） | 稽核日誌項目的保留天數。覆寫與法律保全規則相同。開啟防竄改稽核日誌時不會刪除任何內容。設為 0 可永久保留。 |

### 企業授權 {#enterprise-license}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | （空） | 用於解鎖企業功能（如 SAML、SCIM 與 S3 儲存）的授權金鑰。在啟動時讀取，因此變更後請重新啟動。無效或已過期的金鑰會記錄一則警告，伺服器將在沒有這些功能的情況下執行。在容器中，您也可以改為透過 `SNAPOTTER_LICENSE_KEY_FILE` 掛載它（參見 [Docker secrets](/zh-TW/guide/security#docker-secrets)）。 |

### 外觀 {#appearance}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `DEFAULT_THEME` | `light` | 新工作階段的預設主題。`light`、`dark` 或 `system`。 |
| `DEFAULT_LOCALE` | `en` | 預設介面語言。 |
| `DEFAULT_TOOL_VIEW` | `sidebar` | 預設工具版面配置。`sidebar` 或 `fullscreen`。 |
| `DISABLED_TOOLS` | （空） | 首次啟動時要隱藏的工具 ID 清單，以逗號分隔，例如 `resize,crop,convert`。僅在首次啟動時設定「設定 > 工具」的值，因此管理員之後的變更優先；留空則不隱藏任何工具。未知 ID 會被忽略並在啟動時發出警告。停用基礎工具也會停用其轉換與壓縮預設集。 |
| `DISABLE_AI_TOOLS` | `false` | 設為 `true` 可從格線與搜尋中隱藏所有 AI 工具、拒絕其 API 路由，並在管線與批次執行中略過它們。啟動時讀取，因此變更後請重新啟動。開啟期間，「設定 > AI 功能」不再提供安裝，管理員無法從「設定 > 工具」覆寫。 |

### Docker 權限 {#docker-permissions}

| 變數 | 預設值 | 說明 |
|---|---|---|
| `PUID` | `999` | 以此 UID 執行容器程序。使用綁定掛載時，請設為與主機使用者相符的值（`id -u`）。需要可寫入的根檔案系統；請參閱[安全性指南](/zh-TW/guide/security#why-read-only-is-not-set)。 若無法套用該 ID，容器會回報錯誤並停止，而不是以 999 啟動。 |
| `PGID` | `999` | 以此 GID 執行容器程序。使用綁定掛載時，請設為與主機群組相符的值（`id -g`）。需要可寫入的根檔案系統；請參閱[安全性指南](/zh-TW/guide/security#why-read-only-is-not-set)。 若無法套用該 ID，容器會回報錯誤並停止，而不是以 999 啟動。 |

## Docker 範例 {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## 磁碟區 {#volumes}

Docker Compose 堆疊使用四個磁碟區：

- `/data`（app）- AI 模型、Python 虛擬環境與使用者檔案。掛載此磁碟區，可在重新啟動後保留上傳的檔案與已安裝的 AI 套件組合。
- `/tmp/workspace`（app）- 存放處理中檔案的暫存空間。此磁碟區可以是暫時性的，但掛載它可避免填滿容器的可寫入層。
- `SnapOtter-pgdata`（postgres）- PostgreSQL 資料目錄。其中保存所有關聯式資料（使用者、設定、管線、工作、稽核日誌）。可透過 `pg_dump` 或磁碟區快照進行備份。
- `SnapOtter-redisdata`（redis）- Redis 僅附加檔案，用於持久的工作佇列。
