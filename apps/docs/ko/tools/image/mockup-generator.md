---
description: "원근 변환으로 디자인을 휴대폰, 노트북, 포스터, 머그잔, 티셔츠 템플릿이나 직접 만든 템플릿 이미지에 배치합니다."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 35c3b9b9cd31
i18n_hash_version: 2
---

# Mockup Generator {#mockup-generator}

디자인을 제품 템플릿에 배치합니다. 디자인은 원근 변환으로 템플릿의 화면 또는 인쇄 영역에 맞게 변형된 뒤, 선택적인 그림자와 배경과 함께 합성됩니다. 기본 제공 템플릿에는 휴대폰, 태블릿, 노트북, 모니터, 포스터, 머그잔, 티셔츠가 있습니다. custom 모드는 직접 만든 템플릿 이미지와 인쇄 영역의 네 모서리를 받습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

이미지 파일 하나(디자인)와 JSON `settings` 필드가 포함된 multipart 폼 데이터를 받습니다. custom 모드에서는 이미지 파일을 두 개 보냅니다. 디자인을 먼저, 그다음 템플릿 이미지를 보냅니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| template | string | 아니요 | `"iphone"` | 기본 제공 템플릿 id 또는 `"custom"` |
| customCorners | array | 아니요 | 10% 안쪽 여백의 사각형 | `{x, y}` 점 네 개, 각각 0-1, 템플릿 이미지에 대한 비율, 왼쪽 위에서 시계 방향. custom 모드 전용 |
| fit | string | 아니요 | `"cover"` | 디자인이 인쇄 영역을 채우는 방식: `cover`, `contain` 또는 `stretch` |
| backgroundType | string | 아니요 | `"transparent"` | `transparent`, `solid`, `linear-gradient` 또는 `radial-gradient` |
| backgroundColor | string | 아니요 | `"#f3f4f6"` | 단색 배경의 16진수 색상 |
| gradientStops | array | 아니요 | 보라색 그라디언트 | `{color, position}` 스톱 두 개 이상 (위치 0-100) |
| gradientAngle | number | 아니요 | `135` | 선형 그라디언트 각도 (0-360) |
| padding | integer | 아니요 | `0` | 목업 주위의 여백(픽셀) (0-256) |
| shadowPreset | string | 아니요 | `"none"` | `none`, `subtle`, `medium` 또는 `dramatic` |
| outputFormat | string | 아니요 | `"png"` | `png`, `jpeg` 또는 `webp` |

기본 제공 템플릿 id: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

커스텀 템플릿:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## 참고 사항 {#notes}

- `designCorners`는 패딩과 그림자를 적용한 후 디자인 네 모서리(왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래)의 출력 픽셀 위치를 알려 줍니다.
- custom 모서리 네 개는 해당 순서에서 볼록한 도형을 이루어야 합니다. 나비넥타이 모양이나 오목한 도형은 400으로 거부됩니다.
- 머그잔과 티셔츠 템플릿은 가벼운 음영이 있는 평평한 인쇄 영역을 사용합니다. 디자인이 머그잔의 곡면을 따라 휘어지지는 않습니다.
- `contain`에서는 기기 화면 중 덮이지 않은 부분은 검은색으로 남고, 인쇄 영역 중 덮이지 않은 부분에는 제품이 보입니다.
- 출력 크기는 템플릿(또는 템플릿 이미지)에 패딩과 그림자를 더한 값을 따르며, Resize와 같은 출력 제한이 적용됩니다.
