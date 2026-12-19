---
description: "드롭 섀도우와 배경 상자가 있는 스타일 텍스트 오버레이를 추가합니다."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: c4ce9aecc620
i18n_hash_version: 2
---

# Text Overlay {#text-overlay}

선택적 드롭 섀도우와 반투명 배경 상자와 함께 스타일이 적용된 텍스트를 이미지에 추가합니다. 사진의 제목, 캡션 또는 주석에 적합합니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

이미지 파일과 JSON `settings` 필드를 담은 multipart form data를 받습니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| text | string | Yes | - | 오버레이할 텍스트. 고정된 길이 제한은 없습니다. 설정 페이로드 크기가 한도입니다. |
| fontSize | number | No | `48` | 글꼴 크기(픽셀) (8 ~ 200) |
| color | string | No | `"#FFFFFF"` | 텍스트 색상(hex 형식, `#RRGGBB`) |
| position | string | No | `"bottom"` | 배치: `top`, `center`, `bottom` 또는 `custom`(텍스트를 `x`와 `y`에 배치) |
| x | number | No | `50` | 텍스트 블록의 가로 중심으로, 이미지 너비에 대한 백분율 (0 ~ 100). `position`이 `custom`일 때만 사용됩니다 |
| y | number | No | `50` | 텍스트 블록의 세로 중심으로, 이미지 높이에 대한 백분율 (0 ~ 100). `position`이 `custom`일 때만 사용됩니다 |
| wrap | boolean | No | `true` | 긴 텍스트를 여러 줄로 줄바꿈 |
| maxWidth | number | No | `90` | 줄바꿈된 한 줄의 최대 너비로, 이미지 너비에 대한 백분율 (10 ~ 100) |
| backgroundBox | boolean | No | `false` | 텍스트 뒤에 반투명 배경 사각형 표시 |
| backgroundColor | string | No | `"#000000"` | 배경 상자 색상(hex 형식, `#RRGGBB`) |
| shadow | boolean | No | `true` | 텍스트 뒤에 드롭 섀도우 적용 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

`custom` 위치에 배치하고 이미지 너비의 절반으로 줄바꿈:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

배경 상자 포함:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notes {#notes}

- `top`, `center`, `bottom`에서는 텍스트가 가로로 가운데 정렬됩니다. `top`과 `bottom`은 가장자리에서 글꼴 크기만큼 여백을 둡니다.
- `custom`에서는 블록이 `x`와 `y`를 중심으로 배치되며, 들어갈 수 있으면 이미지 안에 유지됩니다.
- 줄바꿈된 줄은 가운데 정렬됩니다. `maxWidth`보다 넓은 단어 하나는 글자 사이에서 끊어집니다.
- 드롭 섀도우는 70% 검정 불투명도로 2px 오프셋과 3px 블러를 사용합니다.
- 배경 상자는 70% 불투명도로 전체 이미지 너비를 덮으며, 텍스트 블록과 그 위아래로 글꼴 크기의 0.4배만큼의 패딩을 포함합니다.
- 텍스트는 서버의 기본 sans-serif 글꼴로 렌더링됩니다.
- 애니메이션 GIF와 WebP 입력은 모든 프레임에 텍스트가 들어갑니다.
- 한 변이 32767픽셀보다 크게 렌더링될 텍스트는 400으로 거부됩니다. 더 작은 글꼴 크기나 더 짧은 텍스트를 사용하세요.
- 출력 형식은 입력 형식과 일치합니다. HEIC, RAW, PSD, SVG 입력은 처리 전에 자동으로 디코딩됩니다.
