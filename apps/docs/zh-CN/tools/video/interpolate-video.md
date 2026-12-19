---
description: "通过生成新的中间帧来提高视频帧率。"
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 6ac56d983a71
i18n_hash_version: 2
---

# 视频补帧 {#interpolate-video}

通过运动估计生成新的中间帧来提高视频帧率。30 fps 的片段会变成真正的 60 fps，而不是把每一帧复制一遍。这会大量占用 CPU，比[更改帧率](/zh-CN/tools/video/change-fps)慢得多。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

接受包含视频文件和 JSON `settings` 字段的 multipart 表单数据。

## Parameters {#parameters}

| 参数 | 类型 | 必需 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` 设置绝对目标帧率。`multiplier` 乘以源帧率 |
| fps | number | No | `60` | 目标帧率（1-240），当 `mode` 为 `fps` 时使用 |
| multiplier | number | No | `2` | 源帧率倍数，`2` 或 `4`，当 `mode` 为 `multiplier` 时使用 |
| quality | string | No | `standard` | `standard` 或 `high`。`high` 会扩大运动搜索范围，CPU 开销明显更高 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- 输出保留源的容器和音频。音频流直接复制，时长和同步都不会改变。
- 运动估计在遮挡和快速剪切处容易吃力，边缘可能被抹开。`high` 质量会搜索得更广，但无法消除这一点。
- 倍数模式需要能读出源帧率。缺少帧率或帧率为 `0/0` 的文件会返回 400，并要求改用目标帧率。
- 此工具按长任务运行，十分钟的 1080p 片段以 2x 目标补帧可能要花很多分钟。
