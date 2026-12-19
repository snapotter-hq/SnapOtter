---
description: "고정 영역(프리셋으로 저장 가능) 또는 OCR 텍스트 감지로 이미지의 텍스트 워터마크를 자동으로 지우고, LaMa 인페인팅으로 빈 자리를 채웁니다."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 3a53025191cc
i18n_hash_version: 2
---

# 텍스트 워터마크 제거 {#remove-text-watermark}

지울 영역 마스크를 대신 만들고, 물체 지우개가 사용하는 것과 같은 LaMa 인페인팅으로 채웁니다. 직접 칠할 필요가 없으므로 배치 전체와 API에서도 실행할 수 있습니다.

워터마크 위치를 지정하는 방법은 두 가지이며, 함께 사용할 수 있습니다.

- **고정 영역.** 오른쪽 아래 모서리처럼 이미지에 대한 비율로 지정한 사각형입니다. 같은 영역이 모든 사진 크기에 맞게 조정되므로, 워터마크가 항상 같은 자리에 있는 공급업체 하나는 프리셋 하나로 처리됩니다.
- **감지.** OCR이 텍스트를 찾아 그 텍스트만 지웁니다. 영역을 지정하면 감지는 그 안에서만 이루어지므로, 프레임의 다른 곳에 있는 제품 라벨은 건드리지 않습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**처리 방식:** 비동기 (202를 반환하며, 상태는 SSE로 `/api/v1/jobs/{jobId}/progress`를 폴링하여 확인)

**모델 번들:** `object-eraser-colorize` (1-2 GB), 필수. `balanced` 및 `best` 감지기에는 `ocr` 팩도 필요합니다. `fast` 감지기는 이미지에 포함된 Tesseract를 사용합니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| file | file | 예 | - | 이미지 파일 (multipart) |
| regions | array | 아니요 | `[]` | 최대 8개의 사각형 `{x, y, width, height}`, 각각 이미지에 대한 0에서 1 사이의 비율이며 왼쪽 위를 기준으로 합니다. `detect`가 켜져 있지 않으면 필요합니다 |
| detect | boolean | 아니요 | `false` | `false`는 영역을 그린 그대로 지웁니다. `true`는 OCR로 텍스트를 찾아 그것만 지우며, 영역이 주어지면 그 안에서만 찾습니다 |
| sensitivity | integer | 아니요 | `50` | 0-100. 값이 높을수록 감지기가 확신이 낮은 텍스트도 지웁니다. 단어마다 신뢰도를 보고하는 `fast` 감지기에 적용됩니다 |
| padding | integer | 아니요 | `20` | 0-100. 지우기 전에 각 텍스트 상자의 높이에 대한 비율만큼 사방에 더해, 부드러운 가장자리와 안티앨리어싱까지 덮습니다 |
| detector | string | 아니요 | `"fast"` | `fast`, `balanced` 또는 `best` |
| language | string | 아니요 | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` 또는 `ar`. `fast`는 `en`, `de`, `fr`, `es`, `zh`, `ja`를 지원합니다 |
| outputFormat | string | 아니요 | `"png"` | `png`, `jpeg`, `webp` 또는 `avif` |
| quality | integer | 아니요 | `95` | `jpeg`, `webp`, `avif`의 출력 품질 (1-100). PNG는 항상 무손실입니다 |

## 요청 예시 {#example-request}

모든 사진의 오른쪽 아래 모서리에 있는 고정 워터마크:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

아래쪽 띠 안으로 한정한 감지:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## 응답 {#response}

### 초기 응답 (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 최종 결과 (SSE를 통해) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## 프리셋과 배치 {#presets-and-batches}

도구 페이지에서 **프리셋**은 영역과 다른 모든 설정을 이름을 붙여 저장합니다. 영역이 이미지에 대한 비율이므로, 한 사진에서 만든 프리셋은 다른 어떤 크기에도 맞습니다. 여러 파일을 추가해 배치로 실행하거나, n8n 같은 워크플로에서 파일마다 엔드포인트를 한 번씩 호출하세요.

## 참고 사항 {#notes}

- **object-eraser-colorize** 기능 번들이 필요합니다. 설치되어 있지 않으면 코드 `FEATURE_NOT_INSTALLED`와 함께 `409`를 반환합니다. OCR 팩이 없으면 `balanced` 및 `best`는 `503`를 반환합니다.
- 감지에서 텍스트를 찾지 못하면 이미지는 변경 없이 반환되며, 결과에 `warning`가 포함됩니다.
- 감지된 상자는 면적의 절반 이상이 영역 안에 있을 때 영역 안에 있는 것으로 간주됩니다. 영역 경계에 걸친 단어는 대부분이 안쪽에 있으면 포함됩니다.
- 감지는 이미지 전체를 한 번 읽은 뒤 영역으로 걸러냅니다. 매우 흐리거나 심하게 꾸민 워터마크는 OCR이 놓칠 수 있으므로, 그런 경우에는 민감도 임계값을 낮추거나(`sensitivity`를 높임) 고정 영역을 사용하세요.
- 애니메이션 GIF, WebP, APNG 파일과 여러 페이지의 TIFF는 `400`와 코드 `MULTI_FRAME_UNSUPPORTED`로 거부됩니다. 먼저 파일을 개별 이미지로 나누세요.
- 빠른 LaMa 인페인팅을 사용합니다. 물체 지우개의 고품질 확산 모드는 여기서 제공되지 않습니다.
