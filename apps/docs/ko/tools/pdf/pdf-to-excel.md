---
description: "PDF의 표를 Excel 통합 문서나 CSV 파일로 추출합니다."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 3ae6692887b0
i18n_hash_version: 2
---

# PDF를 Excel로 {#pdf-to-excel}

PDF의 표를 스프레드시트로 옮깁니다. 기본적으로 감지된 표는 각각 `.xlsx` 통합 문서 안의 별도 시트가 되며 원본 페이지 이름이 붙습니다(예: `Page 3 Table 1`).

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

PDF 파일과 JSON `settings` 필드가 담긴 multipart 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 형식 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables`는 감지된 표만 추출합니다. `text`는 페이지마다 시트 하나, 텍스트 줄마다 행 하나를 씁니다. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx`는 표나 페이지마다 시트 하나가 있는 통합 문서 하나를 반환합니다. `csv`는 시트가 하나면 `.csv` 파일 하나를, 그렇지 않으면 시트마다 파일 하나가 담긴 `.zip`를 반환합니다. |
| `pages` | string | 모든 페이지 | 읽을 페이지이며 다른 페이지 도구와 같은 문법입니다: `1-3, 5, 8-10`. `z`는 마지막 페이지입니다. |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## 참고 {#notes}

- 허용되는 입력 형식: `.pdf`.
- 오래 걸리는 도구입니다. 파일 하나가 `202`와 `jobId`를 반환하고, 진행 상황은 `/api/v1/jobs/{jobId}/progress`에서 전송됩니다.
- 표 감지는 PDF가 셀 주위에 그린 선을 읽습니다. 공백으로만 나뉜 표는 셀이 합쳐지거나 나뉜 채로 돌아오거나 아예 돌아오지 않을 수 있습니다. 그런 페이지에는 `text` 모드가 정직한 대안입니다. OCR은 이 도구에 포함되지 않으므로 스캔한 페이지는 먼저 [PDF OCR](./ocr-pdf)을 거쳐야 합니다.
- 셀은 텍스트로 기록되므로 앞자리 0과 긴 계좌 번호가 유지됩니다. 파일을 연 뒤 Excel이 숫자처럼 보이는 셀을 변환하자고 제안할 수 있습니다.
- `csv` 출력에서는 `=`, `+`, `-`, `@`로 시작하는 셀 앞에 작은따옴표가 붙습니다. Excel과 LibreOffice가 이를 수식으로 실행하지 않고 텍스트로 표시하도록 하기 위해서입니다. `-3` 같은 일반 숫자는 그대로 둡니다. `xlsx` 출력은 이미 모든 셀을 텍스트로 저장합니다.
- 텍스트 레이어와 감지된 표가 있는 페이지만 시트가 됩니다. 모든 페이지가 스캔본이면 요청이 OCR을 제안하는 `NO_TEXT_LAYER` 422로 실패하고, 페이지에 텍스트는 있지만 선으로 된 표가 없으면 `text` 모드를 언급하는 422로 실패합니다. 혼합 문서에서 건너뛴 페이지는 `scannedPages` 필드에 집계됩니다.
- 응답의 `sheets`, `tables`, `pages` 필드는 얼마나 추출되었는지 알려 줍니다.
