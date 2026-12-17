---
description: "스튜디오 제품 사진을 피사체 주위로 자르고 이미지별로 노출을 보정합니다. 자르기에는 AI 배경 제거를 사용합니다."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 1787140b80c5
i18n_hash_version: 2
---

# 제품 사진 마무리 {#product-photo-finish}

스튜디오 제품 사진에서 피사체를 찾아 여백을 두고 자른 뒤, 이미지마다 노출을 끌어올립니다. 단색 스튜디오 배경에서 촬영한 모든 사진을 위해 만들어졌습니다. 자르기가 배경이 아닌 피사체를 따르므로, 그라데이션 배경, 부드러운 그림자, 프레임 가장자리에 닿은 소품이 있어도 Smart Crop의 Auto Trim처럼 흔들리지 않습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**처리 방식:** 비동기 (202를 반환하며, 상태는 SSE로 `/api/v1/jobs/{jobId}/progress`를 폴링하여 확인)

**모델 번들:** `background-removal` (4-5 GB), 모든 이미지에 필요

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| file | file | 예 | - | 이미지 파일 (multipart) |
| margin | integer | 아니요 | `6` | 피사체 주위에 남기는 공간으로, 피사체 크기에 대한 비율이며 양쪽에 나뉩니다 (0-50). 기본값은 한쪽에 3%를 남깁니다. Smart Crop 트림 모드의 마진과 같은 의미입니다 |
| liftStrength | number | 아니요 | `1` | 노출 보정에 곱하는 배율 (0-2). `0`은 노출을 그대로 두고 `1`는 보정된 기준값입니다 |
| backdrop | string | 아니요 | `"keep"` | `keep`는 자르기 결과에 원래 배경을 남깁니다. `color`는 피사체를 `backgroundColor` 위에 합쳐 평탄화합니다 |
| backgroundColor | string | 아니요 | `"#ffffff"` | `backdrop`가 `color`일 때 사용하는 6자리 16진수 색상 |
| outputFormat | string | 아니요 | `"png"` | `png`, `jpeg`, `webp`, `avif` |
| quality | integer | 아니요 | `95` | `jpeg`, `webp`, `avif`의 출력 품질 (1-100). PNG는 항상 무손실입니다 |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## 응답 {#response}

### 초기 응답 (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 최종 결과 (SSE 경유) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## 작동 방식 {#how-it-works}

1. 배경 제거로 원본 해상도의 마스크를 얻습니다. 알파 값이 40 이상인 모든 픽셀을 둘러싸는 상자가 피사체입니다. 그림자처럼 더 옅은 픽셀은 그 바깥에 남습니다.
2. 상자를 `margin`만큼 넓혀 원본 사진에서 잘라 내므로, 여백은 채워 넣은 캔버스가 아니라 실제 배경입니다.
3. 축소한 이미지에서 테두리 중앙값과 중심부 평균 휘도를 측정합니다.
4. 원본 해상도에서 감마 보정을 적용합니다: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. 어두운 피사체일수록 보정이 강하고 밝은 도자기는 거의 변하지 않습니다. `liftStrength`는 감마가 1에서 얼마나 벗어나는지를 조절합니다.
5. 테두리 중앙값이 60 미만인 배경은 검은색으로 간주하며 밝히지 않습니다. 배경 수준을 향해 4분의 1만큼, 최대 20을 넘지 않게 블랙 포인트를 살짝 당겨 약간의 회색을 남기면서 검정을 더 깊게 합니다.
6. `backdrop`를 `color`로 설정하면 피사체가 선택한 색상 위로 평탄화됩니다.

## 참고 {#notes}

- **background-removal** 기능 번들이 필요합니다. 설치되어 있지 않으면 코드 `FEATURE_NOT_INSTALLED`와 함께 `409`을 반환합니다.
- 이미지에서 피사체를 찾지 못하면 작업이 입력 오류로 실패합니다.
- 애니메이션 GIF, WebP, APNG 파일과 여러 페이지 TIFF는 이 도구가 이미지를 한 장씩 처리하므로 `400` 및 코드 `MULTI_FRAME_UNSUPPORTED`로 거부됩니다. 먼저 파일을 개별 이미지로 나누세요.
- 16비트 PNG 또는 TIFF는 출력 형식이 PNG이고 `backdrop`이 `keep`일 때 16비트로 유지됩니다. 배경색을 지정하거나 JPEG, WebP, AVIF로 출력하면 결과는 8비트입니다.
- 여백, 보정 강도, 배경, 출력 형식을 제외한 모든 값은 이미지별로 자동 계산됩니다. 기본값은 수작업으로 보정한 스튜디오 사진 한 세트에 맞춰 조정되었으므로, `liftStrength`은 취향에 맞게 사용하세요.
