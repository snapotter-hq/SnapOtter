---
description: "이미지의 인쇄 해상도(DPI)를 설정하거나 확인합니다."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: b8ae237fd9ce
i18n_hash_version: 2
---

# 이미지 DPI 설정 {#image-dpi}

이미지에 저장된 인쇄 해상도를 설정하거나, 새 해상도에서도 실제 크기가 같게 유지되도록 픽셀을 리샘플링합니다. 응답에는 변경 전에 파일이 가지고 있던 밀도도 함께 보고됩니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

이미지 파일과 JSON `settings` 필드가 포함된 멀티파트 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | 인치당 점 수로 나타낸 인쇄 해상도(1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly`은 태그만 변경하고, `resample`은 인쇄 크기가 같게 유지되도록 픽셀을 조정합니다 |

### 모드 {#modes}

- `metadataOnly`은 새 밀도 태그를 기록하고 픽셀은 전혀 건드리지 않습니다. 인쇄 크기는 바뀌지만 픽셀 수는 바뀌지 않습니다.
- `resample`은 새 해상도에서도 실제 크기가 유지되도록 픽셀을 조정합니다. 입력에 밀도가 없으면 유지할 실제 크기가 없으므로, 도구는 리샘플링 없이 태그만 기록합니다.

72 DPI로 태그된 3000 x 2000 JPEG는 41.7 x 27.8인치로 인쇄됩니다. 이를 300 DPI로 리샘플링하려면 12,500 x 8,333 픽셀이 필요한데, 이는 67,108,864 픽셀 상한을 넘으므로 실용적인 방향은 해상도를 낮추는 쪽입니다. 같은 파일을 36 DPI로 리샘플링하면 1,500 x 1,000 픽셀이 되며 인쇄 크기는 그대로 유지됩니다.

PNG, JPEG, TIFF는 밀도를 저장합니다. WebP, GIF, AVIF, JXL은 값을 조용히 버리므로, 도구는 이들을 `DPI_UNSUPPORTED_FORMAT`로 거부합니다.

여러 페이지로 된 TIFF는 `metadataOnly` 모드에서 모든 페이지가 유지됩니다. 밀도 태그는 파일 전체에 적용되므로 페이지가 여러 개인 경우 `resample`은 거부되며, 요청은 `INVALID_SETTINGS`로 실패합니다.

애니메이션 APNG는 밀도를 변경하면 애니메이션이 한 프레임으로 평탄화되기 때문에 거부됩니다. 먼저 정지 이미지 PNG로 변환하세요.

## 요청 예시 {#example-request}

픽셀은 건드리지 않고 태그를 300 DPI로 설정합니다.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi`은 입력에 밀도가 없었을 때 `null`입니다.
- `resampled`은 `true`이며, 이는 `mode`가 `resample`이고 픽셀이 조정된 경우에만 해당합니다.

## 참고 {#notes}

- `metadataOnly`은 안전한 기본값입니다. 픽셀을 바꾸지 않고 이미지를 다시 압축하지도 않습니다.
- 리샘플링도 한 변 16,383 픽셀 제한과 출력 픽셀 상한을 따르며, 조정된 이미지가 둘 중 하나라도 넘으면 `RESULT_TOO_LARGE`로 실패합니다.
- 최대 밀도는 2400 DPI입니다.
- 출력은 입력 형식을 유지합니다.
