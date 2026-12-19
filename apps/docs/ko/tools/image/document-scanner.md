---
description: "사진에서 페이지 가장자리를 찾아 원근을 보정하고, 페이지를 평평한 스캔으로 저장합니다."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: bd4cd0a1bc63
i18n_hash_version: 2
---

# 문서 스캔 {#document-scanner}

휴대폰으로 찍은 페이지 사진을 평평한 스캔으로 변환합니다. 이 도구는 페이지 가장자리를 찾고, 원근 왜곡을 제거한 뒤, 페이지를 반듯한 직사각형으로 반환합니다. 페이지의 네 모서리를 직접 지정할 수도 있습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

이미지 파일과 JSON `settings` 필드가 포함된 multipart 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| corners | array | 아니요 | - | 페이지의 네 모서리입니다. 각 모서리는 `{ "x": number, "y": number }` 객체이며, 값은 프레임에 대한 백분율로 0에서 100 사이입니다. `corners`를 지정하지 않으면 도구가 페이지 가장자리를 찾습니다 |
| mode | string | 아니요 | `"color"` | 출력 색상: `color`, `grayscale` 또는 `black-white` |
| maxDimension | integer | 아니요 | `2400` | 스캔의 가장 긴 변의 픽셀 수(400-6000)입니다. 이보다 작은 페이지는 크기를 유지합니다 |

### 모드 {#modes}

| 모드 | 결과 |
|------|--------|
| `color` | 사진의 색상을 유지합니다 |
| `grayscale` | 페이지를 회색조로 변환합니다 |
| `black-white` | 각 픽셀을 검은색 또는 흰색으로 변환합니다. 도구가 페이지를 기준으로 임계값을 계산하므로 회색이나 노란색 배경에서도 텍스트가 선명하게 유지됩니다 |

## 요청 예시 {#example-request}

페이지 가장자리를 자동으로 찾기:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

페이지 모서리를 프레임에 대한 백분율로 직접 지정하기:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` 및 `height`은 스캔의 크기이며 단위는 픽셀입니다.
- 도구가 페이지 가장자리를 찾으면 `detected`는 `true`입니다. 도구가 페이지 가장자리를 찾지 못한 경우와 `corners`를 직접 지정한 경우에는 `false`입니다.
- `corners`는 도구가 사용한 모서리이며, 왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래 순서입니다. 값은 백분율이 아니라 0에서 1 사이의 프레임 비율입니다. 이 값을 `corners` 설정으로 다시 사용하려면 각 값에 100을 곱하세요.

## 참고 사항 {#notes}

- 자동 감지는 페이지가 밝기가 다른 단색 배경 앞에 있을 때 가장 잘 작동합니다. 예를 들어 어두운 테이블 위의 흰 종이가 이에 해당합니다.
- 도구가 페이지 가장자리를 찾지 못하면 전체 프레임을 사용합니다. 요청은 실패하지 않으며 `detected`는 `false`입니다. 더 나은 결과를 얻으려면 `corners`를 직접 지정하세요.
- 네 모서리는 어떤 순서로 지정해도 됩니다. 도구가 왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래 순서로 정렬합니다.
- 네 모서리는 서로 다른 점이어야 하며 볼록한 도형을 이루어야 합니다. 각 변은 프레임의 2% 이상이어야 하고, 도형은 프레임의 2% 이상을 덮어야 합니다. 그렇지 않으면 요청이 `400` 오류로 실패합니다.
- 출력 크기는 사진 속 페이지 가장자리에 따라 결정됩니다. 도구는 가장 긴 변이 `maxDimension` 이하가 될 때까지 스캔을 축소합니다. 스캔을 확대하지는 않습니다.
- 스캔의 픽셀 수가 [`MAX_RESIZE_OUTPUT_PIXELS`](/ko/guide/configuration#env-max-resize-output-pixels)보다 많으면 요청이 `400` 오류로 실패합니다.
- EXIF 방향 정보는 감지 전에 적용되므로 모서리 값은 바로 세운 사진을 기준으로 합니다.
- 투명한 영역은 흰색이 됩니다. 출력 형식은 입력 형식과 같습니다.
