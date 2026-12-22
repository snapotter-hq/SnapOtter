---
description: "在浏览器中或通过 API 编辑 PDF：修改文字、批注、填写表单、签名、涂黑并重新排列页面。"
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 21356e4cde6f
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

一款完整的 PDF 编辑器。在网页应用中，它位于 `/pdf-editor`，涵盖编辑现有文字、添加文字和图片、批注和评论、表单填写和表单创建、可视签名和证书签名、涂黑、页面管理、书签、元数据、页眉、页脚、贝茨编号、水印、导出选项以及比较两个 PDF。每项功能、键盘快捷键和限制请参阅 [PDF Editor 指南](/zh-CN/guide/pdf-editor)。

每次保存都由服务器根据编辑文档生成，因此下载的 PDF 绝不会来自浏览器。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

接受 multipart 表单数据。这是自定义路由：编辑内容放在 `ops` JSON 字段中，而不是标准的 `settings` 字段。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| ops | JSON 字符串或文件部分 | 是 | - | 编辑文档（版本 1）。超过 1 MB 时请作为文件部分发送 |
| sessionId | string | `sessionId` 或 `file` 二选一 | - | 用 `POST /api/v1/tools/pdf/edit-pdf/session` 创建的编辑器会话 |
| file | file | `sessionId` 或 `file` 二选一 | - | 用于不带会话的一次性编辑的 PDF。需要添加图片、PDF 或证书的编辑必须使用会话 |
| password | string | 否 | - | 加密 `file` 的打开密码 |
| clientJobId | string | 否 | - | 用于通过 SSE 跟踪进度的可选 ID |
| fileId | string | 否 | - | 可选的文件库 ID，用于保存编辑后的结果 |
| saveMode | string | 否 | - | `new` 或 `overwrite`，与 `fileId` 一起使用 |

会话路由、完整的编辑文档 schema 和示例见 [REST API 参考](/zh-CN/api/rest#pdf-editor)。

## 示例请求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## 示例响应 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

如果保存无法在同步等待窗口内完成，会返回 `202`，并附带 `jobId` 和 `progressUrl`。连接到 `/api/v1/jobs/<jobId>/progress`，并从完成结果中读取相同的字段。

## 说明 {#notes}

- 接受的输入格式：`.pdf`。
- `warnings` 列出保存时未能精确完成的事项，例如字体回退，或编辑使其失效的现有数字签名。每项都有 `code`、相关的 `objectId` 和一条消息。
- 限制（页面、对象、编辑文档大小、已添加文件、打开的会话）来自[配置](/zh-CN/guide/configuration#processing-limits)中的 `PDF_EDITOR_*` 变量。
