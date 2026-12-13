---
description: "로컬 BLIP 모델로 이미지의 대체 텍스트를 한 문장으로 생성합니다."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 3dd4930ce5b9
i18n_hash_version: 2
---

# AI 대체 텍스트 {#ai-alt-text}

`alt` 속성에 붙여 넣을 수 있는 한 문장으로 이미지를 설명합니다. 설명은 로컬 Salesforce BLIP 모델로 서버에서 실행되므로 이미지가 네트워크를 벗어나지 않습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

이미지 하나와 선택적 `settings` JSON 문자열이 포함된 multipart 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| 설정 | 값 | 기본값 | 효과 |
|------|-----|--------|------|
| `length` | `short`, `medium`, `detailed` | `short` | 설명을 약 80자, 140자, 220자로 제한합니다. |
| `style` | `neutral`, `descriptive` | `neutral` | 중립은 간단한 설명, 묘사는 더 풍부한 장면을 요청합니다. |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## 받는 결과 {#what-you-get-back}

결과는 설명이 담긴 일반 텍스트 `.txt` 파일입니다. 작업 결과에는 `caption`, `length`, `style`, `truncated` 필드도 포함됩니다.

## 참고 {#notes}

- 설명은 모델이 생성합니다. 게시하기 전에 검토하고 필요하면 수정하세요.
- `blip-image-captioning` 기능 번들이 필요합니다. 없으면 경로가 `409 FEATURE_NOT_INSTALLED`를 반환합니다.
- 첫 요청은 모델을 로드하므로 더 오래 걸릴 수 있습니다.
- 애니메이션 이미지는 첫 프레임을 기준으로 설명합니다.
