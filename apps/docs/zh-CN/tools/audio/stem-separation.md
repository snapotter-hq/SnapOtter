---
description: "使用 Demucs 将歌曲分离为人声、鼓、贝斯和其他音轨，以独立文件的形式打包在 ZIP 中。"
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 8306892b3c35
i18n_hash_version: 2
---

# 音轨分离 {#stem-separation}

将歌曲分离为可用于重新混音、采样或伴唱的音轨。双音轨模式会给出人声和其余所有部分（清唱和伴奏）。四音轨模式会给出鼓、贝斯、其他和人声。分离在您的服务器上使用 Demucs 运行，因此音频始终不会离开您的网络。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

接受包含一个音频文件和可选 `settings` JSON 字符串的 multipart 表单数据。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` 返回 `vocals` 和 `accompaniment`。`four-stem` 返回 `drums`、`bass`、`other` 和 `vocals`。 |
| model | string | No | `"htdemucs"` | `htdemucs` 是标准模型。`htdemucs_ft` 会运行四个微调模型，耗时约为四倍，分离效果略为干净。 |
| outputFormat | string | No | `"mp3"` | 每个音轨的格式：`mp3`（320 kbps）、`wav`（16 位）或 `flac`（16 位）。 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

这是一个异步工具。API 会立即返回 `202 Accepted`：

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

通过 `GET /api/v1/jobs/{jobId}/progress` 处的 SSE 跟踪进度。作业完成后，SSE 流会传递带有 `downloadUrl` 的最终结果。下载内容是名为 `<file>_stems.zip` 的 ZIP，每个音轨对应一个文件，例如 `song_vocals.wav` 和 `song_drums.wav`。作业结果会在 `resultPayload.stems` 中列出各音轨的名称。

## Notes {#notes}

- 需要安装 **stem-separation** 功能包。如果该功能包不可用，会返回 `409`，其代码为 `FEATURE_NOT_INSTALLED`，并包含缺失的 `feature`、`featureName` 和 `estimatedSize`。该功能包约 2-3 GB，包含两个模型的权重，因此请求时不会下载任何内容。
- 在 CPU 上分离较慢：预计耗时为歌曲时长的数倍，使用 `htdemucs_ft` 时约为其四倍。NVIDIA GPU 可大幅提速。
- 服务器能解码的输入都可以使用。分离本身以 44.1 kHz 立体声运行，因此单声道源会在每个分轨中得到两个相同的声道。随后每个分轨会重新采样回源文件的采样率（MP3 分轨最高为 48 kHz）。
- 超过 `STEM_MAX_DURATION_S`（默认 20 分钟）的曲目会返回 `400`，因为模型会在内存中多次保存整首曲目。只有在容器内存充足时，才应调高该值，或设为 0 以取消限制。
- 音轨中可能带有其他乐器的微弱痕迹。这是模型的工作方式，不是文件的错误。
- 音轨分离始终在本地 AI 辅助进程中运行，不会转交给远程 AI 工作进程。
