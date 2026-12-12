---
description: "从 Office 文件中移除工作表和电子表格保护，或用已知密码解密文件。"
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: d58ab0256015
i18n_hash_version: 2
---

# 解锁 Office 文件 {#unlock-office}

从 Excel 文件中移除工作表和电子表格保护，或在知道密码时解密 .xlsx、.docx 或 .pptx 文件。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

接受包含 Office 文件和 JSON 字段的 multipart 表单数据 `settings` 。

## Parameters {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| password | string | No | - | 用于解密加密文件的密码（1-256 个字符） |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- 工作表和电子表格保护不是加密。将密码留空即可在没有密码的情况下移除保护。
- 对于使用打开密码加密的文件，请在设置字段中输入该密码。
- 只移除保护元素。单元格值、公式、样式和关系均保持不变。
- 密码错误会返回 400 错误，且不生成输出文件。
- 旧版 .xls、.doc 和 .ppt 文件使用不同的二进制格式，暂不支持。
