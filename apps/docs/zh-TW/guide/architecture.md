---
description: "SnapOtter 的 monorepo 結構、app 與套件架構、請求生命週期，以及資源占用。"
i18n_source_hash: dbd292a9ff03
i18n_provenance: machine
i18n_output_hash: c8e3b77fdee7
i18n_hash_version: 2
---

# 架構 {#architecture}

SnapOtter 是一個以 pnpm workspaces 與 Turborepo 管理的 monorepo。它以 3 容器的 Docker Compose 堆疊部署：SnapOtter app 映像檔、PostgreSQL 17 與 Redis 8。

## 專案結構 {#project-structure}

```
snapotter/
├── apps/
│   ├── api/          # Fastify backend
│   ├── web/          # React + Vite frontend
│   └── docs/         # This VitePress site
├── packages/
│   ├── image-engine/ # Sharp-based image operations
│   ├── media-engine/ # FFmpeg spawn + progress parsing
│   ├── doc-engine/   # qpdf, LibreOffice, ghostscript wrappers
│   ├── ai/           # Python AI model bridge
│   └── shared/       # Types, constants, i18n
└── docker/           # Dockerfile and Compose config
```

## 套件 {#packages}

### `@snapotter/image-engine` {#snapotter-image-engine}

以 [Sharp](https://sharp.pixelplumbing.com/) 為基礎建置的核心影像處理程式庫。它處理所有非 AI 的操作：resize、crop、rotate、flip、convert、compress、strip metadata，以及色彩調整（亮度、對比、飽和度、灰階、懷舊、反轉、色版）。

此套件沒有網路相依，完全在程序內執行。

### `@snapotter/ai` {#snapotter-ai}

呼叫原生和 Python ML 執行環境的橋接層。大多數 Python 工具使用持久性 dispatcher 來預先匯入重型程式庫（PIL、NumPy、MediaPipe、rembg），因此後續呼叫會跳過匯入開銷。OCR 與此可變的共用環境隔離：`fast` 呼叫原生 Tesseract，而 `balanced` 和 `best` 使用專用的持久性 JSONL dispatcher，固定到目前啟用的不可變 RapidOCR/ONNX 世代。每個請求都持有一個 generation lease。啟用時會先對候選世代執行 smoke test，再以原子方式切換到它的 dispatcher。先前的 dispatcher 會先排空，其世代才會被垃圾回收。

**模型不會預先載入。** 每個工具指令碼會在請求時從磁碟載入其模型權重，並在請求結束時捨棄。完整的記憶體剖析請參閱[資源占用](#resource-footprint)。

支援的操作：背景去除（rembg/BiRefNet）、升級（RealESRGAN）、臉部模糊（MediaPipe）、人臉增強（GFPGAN/CodeFormer）、物件擦除（LaMa ONNX）、OCR（Tesseract 和 RapidOCR 搭配 PP-OCR ONNX 模型）、著色（DDColor）、消除噪音、消除紅眼、照片修復、護照照片生成、透明度修正（BiRefNet HR-matting），以及內容感知調整大小（Go caire 二進位檔）。

Python 腳本位於 `packages/ai/python/` 中。大型可選模型包根據需要安裝到持久性 `/data/ai` 卷中。準確的 OCR 使用經簽署、特定於平台的產物；內建的 Tesseract 層級無需下載模型包。

### `@snapotter/shared` {#snapotter-shared}

前端與後端共用的 TypeScript 型別、常數（例如 `APP_VERSION` 與工具定義）以及 i18n 翻譯字串。

## 應用程式 {#applications}

### API（`apps/api`） {#api-apps-api}

一個 Fastify v5 伺服器，公開橫跨五種模態（image、video、audio、PDF、file）的 200+ 個工具路由，負責處理：
- 檔案上傳、暫存工作區管理，以及持久化檔案儲存
- 使用者檔案資料庫（`user_files` 資料表）：預設情況下，已儲存的編輯會儲存為一個獨立的新檔案；而當你覆寫原始檔案時，則儲存為一個與父檔案連結的版本。它會記錄套用了哪些工具（`toolChain`），並為 Files 頁面自動產生縮圖
- 工具執行（將每個工具請求路由至影像引擎或 AI 橋接層）
- 管線協調（依序串接多個工具）
- 透過 BullMQ 工作佇列（pools：image、media、ai、docs、system）進行具並行控制的批次處理
- 使用者驗證、RBAC（admin/user 角色與完整權限集）、API 金鑰管理，以及速率限制
- 團隊管理 - 僅限 admin 的 CRUD；使用者透過其個人檔案上的 `team` 欄位指派至團隊
- 執行階段設定 - `settings` 資料表中的鍵值儲存，可控制 `disabledTools`、`enableExperimentalTools`、`loginAttemptLimit` 與其他運維旋鈕，無需重新部署
- 透過資料庫支援的設定進行自訂品牌與執行階段偏好設定
- 位於 `/api/docs` 的 Scalar/OpenAPI 文件
- 在正式環境中以 SPA 形式提供已建置的前端

主要相依套件：Fastify、Drizzle ORM（pg-core、node-postgres）、Sharp、BullMQ、ioredis、以及用於驗證的 Zod。

伺服器會在 SIGTERM/SIGINT 時處理平順關機：排空 HTTP 連線、停止 BullMQ workers、關閉 Python 分派器，並關閉資料庫連線。

### Web（`apps/web`） {#web-apps-web}

一個以 Vite 建置的 React 19 單頁應用程式。使用 Zustand 進行狀態管理、Tailwind CSS v4 進行樣式設計、Lucide 提供圖示。透過 REST 與 SSE（用於進度追蹤）與 API 溝通。

頁面包含工具工作區、用於管理持久化上傳與結果的 Files 頁面、自動化/管線建構器，以及管理員設定面板。

已建置的前端在正式環境中由 Fastify 後端提供，因此 Docker 容器中沒有獨立的 web 伺服器。

### Docs（`apps/docs`） {#docs-apps-docs}

即此 VitePress 網站。在推送至 `main` 時自動部署至 Cloudflare Pages。

## 請求如何流動 {#how-a-request-flows}

1. 使用者在 web UI 中選取工具並上傳檔案。
2. 前端將含檔案與設定的 multipart POST 送往 `/api/v1/tools/:section/:toolId`。
3. API 路由以 Zod 驗證輸入，然後分派處理。
4. 對於標準工具，工作會依模態排入適當的 BullMQ pool（image、media 或 docs）。程序內的 BullMQ worker 會根據 EXIF 中繼資料自動校正影像方向、執行工具的處理函式，並回傳結果。
5. 對於大多數 AI 工具，TypeScript 橋接層會向持久性 Python dispatcher 發送請求。快速 OCR 則改為呼叫 Tesseract，而準確 OCR 會從目前啟用的不可變 OCR 世代啟動固定的執行檔。請求的 OCR 層級在入口處固定，執行期間永遠不會被默默更改。
6. 工作進度會持久化至 PostgreSQL 中的 `jobs` 資料表，因此狀態可在容器重新啟動後保留。即時更新透過位於 `/api/v1/jobs/:jobId/progress` 的 SSE 傳遞。
7. API 回傳一個 `jobId` 與 `downloadUrl`。使用者從 `/api/v1/download/:jobId/:filename` 下載處理後的檔案。

對於管線，API 會將每個步驟的輸出作為下一步的輸入，依序執行。

對於批次處理，API 會使用具逐步驟子工作的 BullMQ flows，並回傳一個含所有處理後檔案的 ZIP 檔案。

## 資源占用 {#resource-footprint}

SnapOtter 的設計以低閒置記憶體使用為目標。啟動時不會預先載入或保持任何暖機狀態。

### 閒置時 {#at-idle}

Node.js/Fastify 程序、PostgreSQL 與 Redis 都在執行。三個容器（Node.js 程序、Postgres 與 Redis）的典型閒置 RAM 為 **約 200-300 MB**。沒有 Python 程序，記憶體中也沒有模型權重。

### 什麼會啟動，以及何時啟動 {#what-starts-and-when}

| 元件 | 啟動時機 | 作用時的記憶體 |
|-----------|-------------|---------------------|
| Fastify 伺服器 + Postgres + Redis | 容器啟動 | 合計約 200-300 MB |
| BullMQ workers | 容器啟動（程序內） | 每個 pool 一個 worker（image、media、ai、docs、system） |
| Python 分派器 | 首次 AI 工具請求 | Python 直譯器 + 預先匯入的程式庫（PIL、NumPy、MediaPipe、rembg），暖機後約 1.3 GB，無模型權重。在沒有請求的情況下，經過 [`AI_SIDECAR_IDLE_TIMEOUT`](/zh-TW/guide/configuration#env-ai-sidecar-idle-timeout)（600 秒）後結束 |
| 精準 OCR 執行環境 | 首次 `balanced` 或 `best` OCR 請求 | 暖機後約 0.7 GB。同樣在閒置後結束 |
| AI 模型權重 | 特定工具的請求期間 | 從磁碟載入。在 GPU 主機上，它們可在請求之間保持快取（見下文） |

### 模型載入 {#model-loading}

模型權重檔案位於磁碟上的 `/data/ai/models`（`MODELS_PATH`）。每個 AI 工具指令碼僅將自己的模型載入記憶體。

在 GPU 主機上，已載入的模型會保留在工作階段快取中，因此連續執行同一個工具時會略過重新載入。快取預設最多佔用 40% 的 GPU 記憶體（[`AI_SESSION_CACHE_BYTES`](/zh-TW/guide/configuration#env-ai-session-cache-bytes)），模型閒置 [`AI_SESSION_IDLE_TIMEOUT`](/zh-TW/guide/configuration#env-ai-session-idle-timeout)（600 秒）後會被捨棄。在僅有 CPU 的主機上預設沒有快取，因此每個 AI 請求都會載入其模型，並在之後釋放。當分派器因閒置而結束時，所有快取的模型也會隨之釋放。

### 首次 AI 請求的冷啟動 {#first-ai-request-cold-start}

容器啟動時 Python 分派器並未執行。首次 AI 請求會啟動它並等待其就緒，載入程式庫需要幾秒鐘。之後的請求會重複使用執行中的分派器，直到它閒置達到 `AI_SIDECAR_IDLE_TIMEOUT`；將其設為 `0` 可讓它持續執行。文件工具的 Python 程序遵循相同的生命週期。
