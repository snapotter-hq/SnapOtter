---
description: "使用本地 BLIP 模型为图片生成一句话替代文本。"
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 7f0f19e09113
i18n_hash_version: 2
---

# AI 替代文本 {#ai-alt-text}

用一句话描述图片，可粘贴到 `alt` 属性中。描述通过本地 Salesforce BLIP 模型在你的服务器上运行，图片不会离开你的网络。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

接受包含一张图片和可选 `settings` JSON 字符串的 multipart 表单数据。

## 参数 {#parameters}

| 设置 | 取值 | 默认 | 作用 |
|------|------|------|------|
| `length` | `short`、`medium`、`detailed` | `short` | 将描述限制在约 80、140 或 220 个字符。 |
| `style` | `neutral`、`descriptive` | `neutral` | 中性给出简单描述，描述性会要求更完整的场景。 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## 返回内容 {#what-you-get-back}

结果是一个包含描述的纯文本 `.txt` 文件。任务结果还包含 `caption`、`length`、`style` 和 `truncated` 字段。

## 说明 {#notes}

- 描述由模型生成。发布前请检查并修改文字。
- 需要 `blip-image-captioning` 功能包。没有它时路由返回 `409 FEATURE_NOT_INSTALLED`。
- 第一次请求会加载模型，可能耗时更长。
- 动图按第一帧进行描述。
