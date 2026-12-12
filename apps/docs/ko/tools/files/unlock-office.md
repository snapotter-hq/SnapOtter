---
description: "Office 파일에서 시트 및 통합 문서 보호를 제거하거나 알려진 암호로 파일을 해독합니다."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 51a9b5c54268
i18n_hash_version: 2
---

# Office 파일 잠금 해제 {#unlock-office}

Excel 파일에서 시트 및 통합 문서 보호를 제거하거나 암호를 아는 .xlsx, .docx, .pptx 파일을 해독합니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Office 파일과 JSON 필드가 포함된 multipart 양식 데이터를 받습니다 `settings` .

## Parameters {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| password | string | No | - | 암호화된 파일을 해독할 암호(1~256자) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- 시트 및 통합 문서 보호는 암호화가 아닙니다. 암호를 비워 두면 암호 없이 제거됩니다.
- 열기 암호로 암호화된 파일은 해당 암호를 설정 필드에 입력하세요.
- 보호 요소만 제거됩니다. 셀 값, 수식, 스타일, 관계는 그대로 유지됩니다.
- 암호가 틀리면 400 오류를 반환하고 출력 파일을 만들지 않습니다.
- 이전 .xls, .doc, .ppt 파일은 다른 이진 형식을 사용하므로 지원되지 않습니다.
