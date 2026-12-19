---
description: "품질 제어 또는 목표 파일 크기에 맞춰 비디오 파일 크기를 줄입니다."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 5f29b84dfbd6
i18n_hash_version: 2
---

# Compress Video {#compress-video}

설정 가능한 압축 강도와 선택적 해상도 다운스케일링으로 비디오 파일 크기를 줄이거나, 업로드 한도에 맞도록 목표 파일 크기로 압축합니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

비디오 파일과 JSON `settings` 필드가 담긴 multipart form data를 받습니다. 이 엔드포인트는 비동기입니다. 즉시 `202 Accepted`를 반환하고 진행 상황은 `GET /api/v1/jobs/{jobId}/progress`에서 SSE를 통해 스트리밍됩니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | 압축 모드: `quality` 또는 `targetSize` |
| quality | string | No | `"balanced"` | 압축 강도: `light`, `balanced`, `strong`. 모드가 `quality`일 때 사용 |
| resolution | string | No | `"original"` | 출력 해상도: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | 목표 파일 크기(KB, 1 KB = 1000바이트). 모드가 `targetSize`일 때 필수 |

## Example Request {#example-request}

품질 수준과 해상도로 압축:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

10MB 목표로 압축:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- `light` 프리셋은 원본에 가까운 품질을 유지합니다. `strong` 프리셋은 시각적 충실도를 희생하면서 파일 크기를 적극적으로 줄입니다.
- 해상도 다운스케일링(예: 4K에서 720p로)은 압축과 결합되어 크기를 크게 줄입니다.
- 작업이 완료될 때까지 진행 상황 업데이트는 `GET /api/v1/jobs/{jobId}/progress`에서 SSE를 통해 제공됩니다.
- `targetSize` 모드에서는 목표와 감지된 비디오 길이로 비디오 비트레이트를 계산하고 오디오 트랙 몫을 뺀 뒤 H.264 MP4로 인코딩합니다. 결과를 측정하고 파일이 여전히 목표를 넘으면 더 낮은 비트레이트로 한 번 더 시도합니다. 이때 작업 결과에 `targetKb`와 `targetMet: true`가 추가됩니다.
- 대상 모드는 항상 H.264 MP4를 씁니다. `quality`는 무시되고 `resolution`은 계속 적용됩니다.
- 웹 인터페이스는 Discord(10MB), WhatsApp(16MB), 이메일(25MB) 프리셋을 제공하며 `targetSizeKb`를 10000, 16000, 25000으로 보냅니다.
- 시청 가능한 화질을 감당할 수 없을 만큼 작은 목표는 슬라이드쇼를 반환하는 대신 `TARGET_SIZE_EXCEEDED`로 거부됩니다. 길이를 감지할 수 없는 비디오는 `MEDIA_UNDECODABLE`로 실패합니다.
