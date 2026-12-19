---
description: "PDF의 양식 필드를 채우고 결과를 평탄화합니다."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: 2dbef8adfab9
i18n_hash_version: 2
---

# PDF 양식 채우기 {#fill-pdf-form}

PDF의 AcroForm 필드에 값을 입력하고 기본적으로 페이지에 구워 넣어 다운로드한 파일이 더 이상 편집 가능한 양식이 아니게 합니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

PDF 파일과 JSON `settings` 필드가 포함된 multipart 양식 데이터를 받습니다.

## Parameters {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| fields | object | 아니요 | `{}` | 필드 이름에서 값으로의 매핑입니다. 키는 양식의 AcroForm 필드 이름이며 각각 최대 500자이고, 매핑에는 최대 200개 항목이 들어갑니다. |
| flatten | boolean | 아니요 | `true` | 채워진 위젯을 페이지 내용에 구워 넣습니다. 양식을 편집 가능하게 유지하려면 `false`로 설정하세요. |

### 필드 유형 {#field-values}

| 필드 유형 | 값 |
|------------|-------|
| 텍스트 및 여러 줄 텍스트 | 문자열, 최대 20,000자 |
| 확인란 | 불리언(`true`이면 선택) |
| 라디오 그룹 | 선택한 옵션 이름을 나타내는 문자열, 예: `"Yes"` |
| 콤보 상자 | 선택한 옵션 이름을 나타내는 문자열 |
| 목록 상자 | 문자열, 또는 다중 선택 목록용 문자열 배열(최대 100개 값, 각각 최대 2,000자) |

이름은 PDF 자체에서 가져옵니다. 여러 위젯이 공유하는 이름은 그룹 전체를 처리합니다. 라디오 그룹은 활성 상태를 지정한 옵션을 선택하고, 여러 페이지에 반복되는 필드는 각 페이지에서 채워집니다. 문서가 읽기 전용으로 표시한 필드는 그대로 두고 `readOnly`에 나열합니다. 문서에 해당 위젯이 없는 요청 이름은 `unmatched`에 나열합니다. 서명 필드는 입력할 수 없으므로 요청한 서명 이름은 무시되고 일치하지 않는 것으로 보고됩니다.

웹 앱은 PDF를 업로드할 때 같은 이름을 읽습니다. 모든 필드를 표시하고, 읽기 전용 필드는 비활성 상태로 두고, 서명은 건너뛰며, 편집 가능한 값을 `fields`로 보냅니다.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- 허용되는 입력 형식: `.pdf`.
- 이것은 결과를 바로 반환하는 빠른(동기) 도구입니다.
- `flatten`의 기본값은 `true`입니다. 구워 넣은 값은 정적 텍스트로 계속 보이며 출력에 대화형 필드가 없습니다. `flatten: false`이면 값은 PDF 뷰어에서 편집 가능한 상태로 유지됩니다.
- `filled`는 요청이 설정한 필드 이름 수를 셉니다. `unmatched`와 `readOnly`는 작성되지 않은 요청 이름을 나열합니다.
- XFA 양식은 다른 형식이며 여기에서 채울 수 없습니다. 요청은 `XFA_FORM_UNSUPPORTED`로 실패합니다.
- 채울 수 있는 필드가 없는 PDF(텍스트 레이어가 없는 스캔 포함)는 `NO_FORM_FIELDS`로 실패합니다.
- 채우려면 PyMuPDF가 필요합니다. 설치되어 있지 않으면 요청은 `ENGINE_UNAVAILABLE`(503)로 실패합니다.
