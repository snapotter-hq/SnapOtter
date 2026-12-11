---
description: "將 OpenWebUI 或其他 OpenAPI 工具伺服器連接到 SnapOtter，並了解哪些端點可以從聊天用戶端使用。"
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 35f8dbb4c9ca
i18n_hash_version: 2
---

# OpenWebUI 與 OpenAPI 工具伺服器 {#openwebui-and-openapi-tool-servers}

SnapOtter 在兩個公開 URL 上發佈完整的 OpenAPI 3.1 文件：

| 格式 | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

兩者描述同一個 API。OpenWebUI 和大多數 OpenAPI 工具伺服器會取得 JSON 形式。

## 連接 OpenWebUI {#connect-openwebui}

1. 在 SnapOtter 中開啟設定，在 API 金鑰下建立 API 金鑰。金鑰以 `si_` 開頭，只顯示一次。
2. 在 OpenWebUI 中開啟設定 > 整合（管理部分），然後開啟工具。點擊 Connectors（或 External Tool Servers）旁的加號，新增 OpenAPI 連接器。
3. 將基礎 URL 設定為 `http://<snapotter-host>:1349`。在進階部分，將 openapi.json 的 URL 或路徑設定為 /api/v1/openapi.json。
4. 將驗證設定為 Bearer，並貼上 `si_...` 金鑰。
5. 儲存、驗證連線、啟用工具，然後開始聊天。

如果 SnapOtter 執行在 `/snapotter` 這樣的 `BASE_PATH` 下，請將前置詞放入基礎 URL（`http://host/snapotter`），並將 openapi.json 路徑保留為 /api/v1/openapi.json。規格的 `servers` 項目會遵循 `BASE_PATH`，因此工具伺服器發出的請求會保留在該前置詞下。

當 OpenWebUI 和 SnapOtter 執行在不同容器中時，`localhost` 指向 OpenWebUI 容器。請使用兩個容器都能解析的主機名稱，例如 Compose 服務名稱（`http://snapotter:1349`）或你的區域網路位址。如果 API 可以從主機瀏覽器存取，但無法從 OpenWebUI 存取，通常就是這個原因。

## 聊天用戶端中可用的功能 {#what-works-from-a-chat-client}

唯讀路由和 JSON 輸入路由可透過 OpenAPI 運作，API 金鑰有權呼叫的管理和中繼資料端點也是如此。範例包括 `GET /api/v1/config/auth`、`GET /api/v1/features`、`GET /api/v1/tools/popular` 和 `GET /api/v1/meme-templates/list`。金鑰的使用者和角色決定其中哪些會成功。

## 原生 OpenAPI 無法完成的功能 {#what-does-not-work-over-raw-openapi}

幾乎所有工具路由都接受帶有二進位 `file` 部分的 `multipart/form-data`。通用 OpenAPI 工具執行器會根據模型回覆建構 JSON 參數，無法產生二進位檔案上傳，因此「resize this image」這樣的提示沒有可傳送的內容。需要檔案的批次和管線步驟會遇到同樣的限制，長時間執行的工具會傳回 `202 Accepted`，工作稍後完成。非同步約定請參閱 [Progress Tracking](/zh-TW/api/rest#progress-tracking)。

先將檔案上傳到檔案庫並不能自行消除這項限制。`fileId` 表單欄位會為工具呼叫選擇現有的檔案庫項目，但工具路由仍然要求帶有檔案部分的 multipart 請求。

對於檔案工作流程，請改用下列路徑之一：

- **自建 MCP 伺服器。** 它接受本機路徑、檔案庫 `fileId` 或 URL，並在背景處理上傳、非同步等待和下載。已在 [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710) 中提出請求。
- **自建工具或指令碼。** 攜帶 API 金鑰傳送 multipart 請求，然後在工作完成後取得 `downloadUrl`。[REST API Reference](/zh-TW/api/rest#using-tools) 展示了請求形式。

## 疑難排解 {#troubleshooting}

- 每次呼叫都傳回 `401` 表示金鑰缺少、已過期，或沒有該路由的權限。
- 規格 URL 傳回 `404` 通常表示主機或連接埠錯誤，或缺少 `BASE_PATH` 前置詞。
- 成功取得後工具清單為空通常表示工具伺服器無法存取 API 主機，而不是規格不完整。規格列出了每條路由。

`/api/docs` 上的互動式參考使用同一份來源文件，因此那裡缺少的內容在提供的規格中也會缺少。
