---
description: "파형 이미지에서 오디오 엔벨로프를 다시 만듭니다."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 9caa825d2c31
i18n_hash_version: 2
---

# 파형에서 오디오로 {#waveform-to-audio}

파형 이미지를 다시 소리로 바꿉니다. 결과는 이미지의 진폭 엔벨로프를 따르며 원본 녹음이 아닙니다. 파형 이미지는 시간에 따른 음량만 담고 원본의 위상과 주파수 성분은 잃습니다. 그래서 이 도구는 그 엔벨로프로 만든 새 톤이나 노이즈를 씁니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

이미지 파일과 JSON `settings` 필드가 담긴 multipart 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| duration | number | 아니요 | `5` | 출력 길이(초, 0.5~120) |
| carrier | string | 아니요 | `"tone"` | `tone` 또는 `noise`. 엔벨로프가 형성하는 신호 |
| frequency | number | 아니요 | `220` | 톤 주파수(Hz, 40~12000). 노이즈에서는 무시 |
| gainDb | number | 아니요 | `0` | 게인(dB, -30~24) |
| channelMode | string | 아니요 | `"mono"` | `mono`는 파형 하나를 읽습니다. `stereo`는 위아래로 놓인 파형 두 개를 읽어 위를 왼쪽, 아래를 오른쪽으로 씁니다 |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## 참고 {#notes}

- 잉크가 가장 많은 행을 기준선으로 삼고, 이미지 열마다 진폭을 하나씩 뽑아 그 열을 출력 길이에 펼칩니다.
- 단색 배경이 가장 좋습니다. 배경색은 이미지 모서리에서 읽습니다. 읽을 수 있는 파형이 없으면 무음 파일 대신 400을 반환합니다.
- 출력은 항상 44.1 kHz 16비트 PCM WAV입니다. 모노는 한 채널, 스테레오는 위아래로 놓인 파형 두 개를 전제로 합니다.
- 이것은 이미지의 소리화이며 복원이 아닙니다. 원래 소리가 필요하면 원본 오디오 파일을 사용하세요.
