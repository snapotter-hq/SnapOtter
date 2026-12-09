---
description: "임의의 각도로 이미지를 회전하고 가로 또는 세로로 뒤집습니다."
i18n_source_hash: acd7099eef06
i18n_provenance: human
i18n_output_hash: f42f26789b3f
i18n_hash_version: 2
---

# 이미지 회전 및 뒤집기 {#rotate-flip}

임의의 각도로 이미지를 회전하고 가로 또는 세로로 뒤집습니다. 회전과 뒤집기 작업을 단일 요청으로 결합할 수 있습니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/rotate`

이미지 파일과 JSON `settings` 필드가 포함된 multipart form data를 허용합니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| angle | number | No | `0` | 회전 각도(도, 시계 방향). 임의의 숫자 값을 허용합니다. |
| horizontal | boolean | No | `false` | 이미지를 가로로 뒤집기(미러) |
| vertical | boolean | No | `false` | 이미지를 세로로 뒤집기 |
| transparent | boolean | No | `false` | 90도 배수가 아닌 회전으로 추가되는 모서리를 투명하게 채웁니다. PNG, WebP, AVIF, TIFF, JXL 출력만 알파 채널을 유지할 수 있습니다. JPEG와 GIF는 불투명한 검정으로 남습니다. 명시적인 배경색이 지정되면 그 색이 우선합니다. |

## Example Request {#example-request}

시계 방향으로 90도 회전:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

가로로 뒤집기:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

회전과 뒤집기를 함께:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Notes {#notes}

- 회전이 먼저 적용된 다음 뒤집기 작업이 적용됩니다.
- 90도가 아닌 회전(예: 45도)은 회전된 이미지에 맞게 캔버스를 확장합니다. `transparent`가 true이고 출력 형식이 알파를 지원하면(PNG, WebP, AVIF, TIFF, JXL) 드러난 모서리가 투명해집니다. JPEG와 GIF는 불투명한 검정 모서리를 유지합니다.
- 일반적인 값: 90, 180, 270(4분의 1 회전).
- EXIF 방향은 처리 전에 자동으로 적용되므로 회전은 시각적 방향을 기준으로 합니다.
