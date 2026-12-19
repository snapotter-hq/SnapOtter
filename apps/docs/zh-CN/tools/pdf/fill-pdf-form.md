---
description: "填写 PDF 的表单字段并拼合结果。"
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: 8569e02cf981
i18n_hash_version: 2
---

# 填写 PDF 表单 {#fill-pdf-form}

在 PDF 的 AcroForm 字段中输入值，并默认将值烘焙到页面中，使下载的文件不再是可编辑表单。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

接受包含 PDF 文件和 JSON `settings` 字段的 multipart 表单数据。

## Parameters {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| fields | object | 否 | `{}` | 字段名到值。键是表单的 AcroForm 字段名，每个最多 500 个字符，映射最多包含 200 个条目。 |
| flatten | boolean | 否 | `true` | 将填写后的控件烘焙到页面内容中。设为 `false` 可保留可编辑表单。 |

### 字段类型 {#field-values}

| 字段类型 | 值 |
|------------|-------|
| 文本和多行文本 | 字符串，最多 20,000 个字符 |
| 复选框 | 布尔值（`true` 表示勾选） |
| 单选按钮组 | 表示所选选项名称的字符串，例如 `"Yes"` |
| 组合框 | 表示所选选项名称的字符串 |
| 列表框 | 字符串，或多选列表的字符串数组（最多 100 个值，每个最多 2,000 个字符） |

名称来自 PDF 本身。多个控件共用的名称会处理整个组：单选按钮组会采用你所命名其启用状态的选项，多个页面上重复的字段会在每一页填写。文档标记为只读的字段会保持不变，并列在 `readOnly` 中。请求的名称在文档中没有对应控件时，会列在 `unmatched` 中。签名字段无法输入，因此请求的签名字段名会被忽略并报告为不匹配。

上传 PDF 时，Web 应用读取相同的名称：它会显示所有字段，将只读字段保持为禁用状态，跳过签名，并将可编辑的值作为 `fields` 发送。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- 接受的输入格式：`.pdf`。
- 这是一个快速（同步）工具，直接返回结果。
- `flatten` 默认为 `true`。烘焙后的值仍以静态文本显示，输出中没有交互式字段。使用 `flatten: false` 时，值在 PDF 查看器中仍可编辑。
- `filled` 统计请求设置的字段名数量。`unmatched` 和 `readOnly` 列出未写入的请求名称。
- XFA 表单是另一种格式，无法在此填写；请求会以 `XFA_FORM_UNSUPPORTED` 失败。
- 没有可填写字段的 PDF，包括没有文本层的扫描件，会以 `NO_FORM_FIELDS` 失败。
- 填写需要 PyMuPDF。未安装时，请求会以 `ENGINE_UNAVAILABLE` (503) 失败。
