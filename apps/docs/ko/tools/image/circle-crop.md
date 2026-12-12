---
description: "이미지를 투명한 모서리를 가진 중앙 정렬된 원으로 자릅니다."
i18n_source_hash: 790a646f9af2
i18n_provenance: human
i18n_output_hash: 8e92e7f5a83c
i18n_hash_version: 2
---

# Circle Crop {#circle-crop}

이미지를 투명한 모서리를 가진 중앙 정렬된 원으로 자릅니다. 조정 가능한 확대/축소, 오프셋, 테두리, 출력 크기를 지원합니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/circle-crop`

이미지 파일과 JSON `settings` 필드가 포함된 multipart form data를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| zoom | number | 아니요 | `1` | 확대 계수 (1-5); 값이 높을수록 더 좁게 자름 |
| offsetX | number | 아니요 | `0.5` | 수평 중심 위치 (0-1) |
| offsetY | number | 아니요 | `0.5` | 수직 중심 위치 (0-1) |
| borderWidth | integer | 아니요 | `0` | 테두리 너비 픽셀 (0-200) |
| borderColor | string | 아니요 | `"#ffffff"` | 테두리 16진수 색상 |
| background | string | 아니요 | `"transparent"` | 모서리 채우기: `"transparent"` 또는 16진수 색상 |
| outputSize | integer | 아니요 | - | 최종 정사각형 크기 픽셀 (16-16383). 출력은 출력 픽셀 한도를 통해서도 제한됩니다. |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/circle-crop \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"zoom": 1.2, "borderWidth": 4, "borderColor": "#333333"}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo_circle.png",
  "originalSize": 2450000,
  "processedSize": 185000
}
```

## 참고 사항 {#notes}

- 정지 이미지 출력은 PNG(`_circle.png`), 다중 프레임 입력은 애니메이션 WebP(`_circle.webp`)입니다. 둘 다 투명한 모서리를 위해 8비트 알파를 보존하며, WebP는 애니메이션의 모든 프레임도 함께 유지합니다(파일 확장자는 입력의 프레임 수에 따라 결정됩니다).
- 원은 이미지의 짧은 쪽 안에 내접합니다. 더 좁게 자르려면 `zoom`을(를) 사용하고, 보이는 영역을 이동하려면 `offsetX`/`offsetY`을(를) 사용하세요.
- `outputSize`이(가) 제공되면, 자르기 후 결과가 해당 정사각형 크기로 조정됩니다.
- HEIC, RAW, PSD, SVG 입력은 처리 전에 자동으로 디코딩됩니다.
