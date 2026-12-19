---
description: "PDF에 포함된 이미지를 원래 해상도로 추출합니다."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: cdba0ba39c36
i18n_hash_version: 2
---

# PDF에서 이미지 추출 {#extract-pdf-images}

PDF 안에 저장된 이미지 개체를 발행자가 포함한 해상도 그대로 별도 이미지 파일로 꺼냅니다. [PDF를 이미지로](/ko/tools/pdf/pdf-to-image)와는 다릅니다. 그 도구는 선택한 DPI로 페이지 전체를 래스터화하고, 이 도구는 원본 이미지를 돌려주고 페이지 레이아웃은 남기지 않습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

PDF 파일과 선택적 JSON `settings` 필드를 담은 multipart 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| pages | string | 아니요 | `"all"` | 읽을 페이지: `all` 또는 `1-3, 5, 8-10` 같은 목록 |
| minSize | integer | 아니요 | `0` | 이 픽셀 수보다 좁거나 낮은 이미지는 건너뜁니다(0-16383). 0은 모든 크기를 유지합니다 |
| format | string | 아니요 | `"original"` | `original`은 PDF에 저장된 바이트를 유지합니다. `png` 또는 `jpg`은 모든 이미지를 다시 인코딩합니다 |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## 참고 {#notes}

- 한 장의 이미지가 파일 안에서는 여러 이미지 개체인 경우가 많습니다. 소프트 마스크(투명도)가 두 번째 개체이기 때문입니다. 마스크는 이미지의 알파 채널에 합쳐지므로 보이는 이미지는 한 번씩 나옵니다.
- 여러 페이지에 놓인 이미지는 한 번만 추출됩니다. `duplicates`은 건너뛴 반복 횟수를 셉니다.
- `original`은 그대로 쓸 수 있을 때 발행자의 바이트를 유지합니다. CMYK 스트림, 인덱스 색상, 소프트 마스크, 뷰어가 열 수 없는 스트림 형식은 디코딩해 PNG로 씁니다.
- 이미지를 두 개 이상 추출하면 출력은 ZIP입니다. 이미지가 하나면 그 이미지 파일로 돌아옵니다.
- 각 이미지는 100메가픽셀로 제한되며, 한 실행은 1000개 이미지 또는 512MB 이미지 데이터에서 멈춥니다.
- 이 도구는 서버 이미지에 PyMuPDF가 필요합니다. 공식 이미지에 포함되어 있으며, 사용자 빌드가 이를 빼면 API가 `503 ENGINE_UNAVAILABLE`를 반환합니다.
