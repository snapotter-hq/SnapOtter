---
description: "MP3, WAV, OGG, FLAC, M4A 형식 간 또는 목표 파일 크기로 오디오를 변환합니다."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 18452c951a80
i18n_hash_version: 2
---

# Convert Audio {#convert-audio}

출력 비트레이트와 샘플 레이트를 설정해 MP3, WAV, OGG, FLAC, M4A 등 일반적인 형식 간에 오디오 파일을 변환하거나, 업로드 한도에 맞도록 목표 파일 크기로 압축합니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

오디오 파일과 JSON `settings` 필드가 포함된 multipart form data를 받습니다.

## 파라미터 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | 출력 형식: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | No | `"bitrate"` | 변환 모드: `bitrate` 또는 `targetSize` |
| bitrateKbps | integer | No | `192` | 출력 비트레이트(kbps, 32~320). 모드가 `bitrate`일 때 사용 |
| targetSizeKb | number | No | - | 목표 파일 크기(KB, 1 KB = 1000바이트). 모드가 `targetSize`일 때 필수. `mp3`와 `m4a`만 이를 충족할 수 있습니다 |
| sampleRate | integer | No | 원본 레이트 | 출력 샘플 레이트(Hz 단위): `8000`, `16000`, `22050`, `32000`, `44100`, `48000` 또는 `96000`. 96000은 mp3 이외의 형식에서 사용할 수 있으며, mp3는 최대 48000입니다. 생략하면 원본 레이트 유지 |

## 요청 예시 {#example-request}

192 kbps MP3로 변환:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

5MB 목표로 압축:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## 참고 {#notes}

- 지원되는 입력 형식에는 MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF, OPUS가 포함됩니다.
- 비트레이트는 손실 형식(MP3, OGG, M4A)에만 적용됩니다. WAV 및 FLAC 같은 무손실 형식은 이 설정을 무시합니다.
- MP3 출력은 최대 48000 Hz의 샘플 레이트를 지원합니다. 96000 Hz 옵션은 WAV, OGG, FLAC, M4A에만 적용됩니다.
- MP3 비트레이트는 샘플 레이트에 따라 상한이 정해집니다. 8000 Hz에서는 최대 64 kbps, 16000 또는 22050 Hz에서는 최대 160 kbps입니다. 상한을 초과하는 요청은 조용히 낮춰지는 대신 거부됩니다.
- 출력 파일 이름은 원래 이름을 유지하고 새 확장자를 사용합니다.
- `targetSize` 모드에서는 목표와 감지된 오디오 길이로 고정 비트레이트를 계산해 출력이 목표 이하로 유지되도록 합니다. 작업 결과에는 `targetKb`, `targetMet: true`, 선택된 `bitrateKbps`가 추가됩니다.
- 대상 모드에는 `mp3` 또는 `m4a` 출력이 필요합니다. 이들은 크기가 비트레이트를 따르는 고정 비트레이트 인코더입니다. `wav`, `flac`, `ogg`는 `AUDIO_TARGET_FORMAT_UNSUPPORTED`로 거부됩니다.
- 대상 모드는 32 kbps 아래로 내려가지 않습니다. 해당 하한에서 클립에 비해 너무 작은 목표는 `AUDIO_TARGET_UNREACHABLE`로 거부되며, 메시지에 오디오가 도달할 수 있는 최소 크기가 표시됩니다. 길이를 감지할 수 없으면 요청은 `AUDIO_DURATION_UNKNOWN`으로 실패합니다.
- MP3 대상 모드에서는 출력 샘플 레이트가 낮을 때 계산된 비트레이트가 형식의 상한으로 낮아집니다(8000 Hz에서 64 kbps, 16000 또는 22050 Hz에서 160 kbps). 그러면 파일은 더 작아질 뿐입니다.
