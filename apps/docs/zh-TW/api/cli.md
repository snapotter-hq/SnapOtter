---
description: "用於自架 SnapOtter 伺服器的命令列用戶端。安裝、設定、指令、JSON 模式與結束代碼。"
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 4963fc46d6ba
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

用於自架 SnapOtter 伺服器的命令列用戶端。它會將檔案上傳至某個工具、追蹤工作（同步回應 `200` 或排入佇列 `202`），並儲存結果，讓指令碼與 CI 工作不必再用 curl 組合 multipart 請求。

此 CLI 是建立在公開 API 上的輕量用戶端，不包含影像、媒體或文件引擎。

## 安裝 {#install}

此套件未發佈至 npm。請從原始碼檢出執行，或在建置後進行連結。

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

需要 Node 22.22 或更新版本。

## 設定 {#configure}

在 SnapOtter 的 Settings > API Keys 中建立 API 金鑰。透過 `POST /api/auth/login` 取得的工作階段權杖也可以使用。

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

檔案會寫入 `~/.config/snapotter/config.json`，權限為 `0600`。在 Windows 上則依循 `XDG_CONFIG_HOME` 或 `%USERPROFILE%\.config`。可用 `--config` 或 `SNAPOTTER_CONFIG` 變更位置。

命令列旗標優先於環境變數，環境變數優先於設定檔：

| 設定項目 | 旗標 | 環境變數 |
|---|---|---|
| 伺服器 URL | `--url` | `SNAPOTTER_URL` |
| API 金鑰 | `--api-key` | `SNAPOTTER_API_KEY` |

CI 執行可以完全不使用設定檔：

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## 使用方式 {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

工具 ID 也可以直接當作指令，因此 `snapotter resize photo.jpg` 等同於 `snapotter run resize photo.jpg`。

設定是一個 JSON 物件，可直接內嵌，也可寫成 `@file`。`snapotter tools` 會列出此版本已知的 ID。若 CLI 比伺服器舊，請用 `--path image/new-tool` 傳入原始路徑。

未使用 `-o` 時，結果會以伺服器選定的檔名儲存在目前目錄。除非傳入 `--force`，否則不會覆寫既有檔案。

進度會輸出到 stderr。成功時，stdout 只包含已儲存檔案的絕對路徑，因此 `out=$(snapotter resize photo.jpg -s '{"width":100}')` 可以正常運作。

### 管線 {#pipelines}

API 的管線端點接受相同的上傳，因此可以用 `run` 來驅動：

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### 佇列中的工作 {#queued-jobs}

執行時間較長的工具，以及任何同步時窗已到期的工具，都會回應 `202`。CLI 會輪詢 `GET /api/v1/jobs/:jobId`，直到工作結束。使用 `--timeout` 限制等待時間（預設 300 秒），使用 `--request-timeout` 限制每個 HTTP 請求（預設 120 秒）。

等待逾時後，工作可能仍在執行。錯誤中會附上工作 ID：

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON 模式 {#json-mode}

`--json` 會在 stdout 輸出單一物件並隱藏進度。錯誤同樣以 JSON 回傳，其中包含結束代碼。

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

成功時的格式：

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

錯誤時的格式：

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## 結束代碼 {#exit-codes}

| 代碼 | 意義 |
|---|---|
| 0 | 成功 |
| 1 | 非預期錯誤 |
| 2 | 用法錯誤（旗標無效、缺少檔案、未知工具） |
| 3 | 設定錯誤（缺少 URL 或 API 金鑰） |
| 4 | 驗證失敗 |
| 5 | 伺服器或網路錯誤 |
| 6 | 工作失敗或已取消 |
| 7 | 追蹤工作時逾時 |

## 限制 {#limits}

- 除非工具接受多個檔案，否則每次呼叫處理一個檔案；將所有檔案放在工具 ID 之後，CLI 會將它們以個別的 `file` 部分送出。
- 目前尚不支援批次（`/batch`）與檔案庫操作。
- 上傳前會將整個檔案讀入記憶體，因此目前極大的影片最好用 `curl` 傳送。
