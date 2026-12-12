---
description: "将 PDF 中的表格提取到 Excel 工作簿或 CSV 文件。"
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 4c21bdf43abd
i18n_hash_version: 2
---

# PDF 转 Excel {#pdf-to-excel}

把 PDF 中的表格取到电子表格里。默认情况下，每个检测到的表格都会成为 `.xlsx` 工作簿中独立的工作表，并以来源页面命名（例如 `Page 3 Table 1`）。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

接受包含 PDF 文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` 只提取检测到的表格。`text` 每页一个工作表，每行文本一行。 |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` 返回一个工作簿，每个表格或页面一个工作表。`csv` 在只有一个工作表时返回单个 `.csv`，否则返回每个工作表一个文件的 `.zip`。 |
| `pages` | string | 所有页面 | 要读取的页面，语法与其他页面工具相同：`1-3, 5, 8-10`。`z` 表示最后一页。 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## 说明 {#notes}

- 接受的输入格式：`.pdf`。
- 这是长时间运行的工具：单个文件返回 `202` 和 `jobId`，进度从 `/api/v1/jobs/{jobId}/progress` 推送。
- 表格检测会读取 PDF 在单元格周围绘制的线条。仅靠间距分隔的表格可能返回合并或拆分的单元格，也可能完全找不到；`text` 模式是这类页面的诚实退路。OCR 不属于此工具，扫描页面需要先经过 [PDF OCR](./ocr-pdf)。
- 单元格以文本写入，因此前导零和较长的账号不会丢失。打开文件后，Excel 可能会提示转换看似数值的单元格。
- 使用 `csv` 输出时，以 `=`、`+`、`-` 或 `@` 开头的单元格会在前面加一个撇号，这样 Excel 和 LibreOffice 会把它显示为文本，而不是当作公式运行。`-3` 这样的普通数字保持原样。`xlsx` 输出本来就把每个单元格存为文本。
- 只有带文本层且检测到表格的页面才会成为工作表。当每一页都是扫描件时，请求会失败并返回提供 OCR 的 `NO_TEXT_LAYER` 422；当页面有文本但没有带线条的表格时，会失败并返回指出 `text` 模式的 422。混合文档中被跳过的页面会计入 `scannedPages` 字段。
- 响应中的 `sheets`、`tables` 和 `pages` 字段说明提取了多少内容。
