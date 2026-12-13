---
description: "使用本機 BLIP 模型為圖片產生一句話替代文字。"
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 7e3685353fb5
i18n_hash_version: 2
---

# AI 替代文字 {#ai-alt-text}

用一句話描述圖片，可貼到 `alt` 屬性中。描述透過本機 Salesforce BLIP 模型在你的伺服器上執行，圖片不會離開你的網路。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

接受包含一張圖片和選用 `settings` JSON 字串的 multipart 表單資料。

## 參數 {#parameters}

| 設定 | 值 | 預設 | 作用 |
|------|-----|------|------|
| `length` | `short`、`medium`、`detailed` | `short` | 將描述限制在約 80、140 或 220 個字元。 |
| `style` | `neutral`、`descriptive` | `neutral` | 中性提供簡單描述，描述性會要求更完整的場景。 |

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## 回傳內容 {#what-you-get-back}

結果是包含描述的純文字 `.txt` 檔案。工作結果也包含 `caption`、`length`、`style` 和 `truncated` 欄位。

## 說明 {#notes}

- 描述由模型產生。發布前請檢查並修改文字。
- 需要 `blip-image-captioning` 功能包。沒有它時路由回傳 `409 FEATURE_NOT_INSTALLED`。
- 第一次請求會載入模型，可能耗時更久。
- 動畫圖片依第一幀描述。
