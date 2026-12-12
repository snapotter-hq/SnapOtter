---
description: "将 Word 文档转换为 Markdown，图片保留在 media 文件夹中。"
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 0aa8f797fc89
i18n_hash_version: 2
---

# Word 转 Markdown {#word-to-markdown}

把 Word 文档（DOCX）转换成可以放进 wiki、文档站或 Git 仓库的 Markdown。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

接受带 `.docx` 文件的 multipart 表单数据。

## Parameters {#parameters}

此工具没有可配置的参数。上传 Word 文档即可得到 Markdown。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## 你会得到什么 {#what-you-get-back}

不含图片的文档会以单个 `.md` 文件返回。含图片的文档会以 `.zip` 返回，内含 `<name>.md` 和 `media/` 文件夹。Markdown 中的图片链接是相对路径，请把文件夹放在文件旁边。

标题、列表、加粗、斜体、链接、代码块和表格都会转换为 Markdown。转换在服务器上由 Pandoc 完成。

## Notes {#notes}

- 支持的输入格式：`.docx`。
- 损坏或无法读取的 DOCX 会以 `400` 和错误码 `DOCUMENT_UNREADABLE` 拒绝，而不是返回空文件。
- 反方向可以用 [Markdown 转 Word](./markdown-to-docx) 读取 `.md` 文件。
- [PDF 转 Markdown](../pdf/pdf-to-markdown) 对 PDF 做同样的工作。
