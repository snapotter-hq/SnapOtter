---
description: "PDF에서 텍스트나 직접 그린 영역을 영구적으로 제거합니다(검증된 실제 마스킹)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 92dad24669fc
i18n_hash_version: 2
---

# Redact PDF {#redact-pdf}

검증된 실제 마스킹을 사용하여 지정된 텍스트, 또는 표시한 페이지의 모든 영역을 PDF에서 영구적으로 제거합니다. 마스킹된 내용은 검은 상자로 덮이는 것이 아니라 파일에서 완전히 제거됩니다.

앱에서 **Draw areas**를 클릭해 페이지를 열고, 제거해야 하는 모든 것(텍스트, 이미지, 스캔한 내용, 서명) 위에 상자를 드래그하세요. 상자를 드래그하면 이동하고, 모서리를 드래그하면 크기가 조절됩니다. 표시한 영역은 한 번에 하나의 파일에 적용됩니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

PDF 파일과 JSON `settings` 필드가 포함된 multipart form data를 받습니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | `terms` 또는 `areas` 중 하나 | `[]` | 마스킹할 텍스트 문자열 (최대 50개 항목, 각각 최대 200자) |
| areas | object[] | `terms` 또는 `areas` 중 하나 | `[]` | 마스킹할 영역, 최대 200개. 각 영역은 `{page, x, y, w, h}`입니다. `page`는 0부터 시작하며, `x`, `y`, `w`, `h`는 표시된 페이지에 대한 비율입니다(왼쪽 위가 원점이며 페이지 회전과 크롭 박스가 적용됨) |
| fill | string | No | `"black"` | 남는 상자의 색상: `black` 또는 `white` |
| caseSensitive | boolean | No | `false` | 대소문자를 구분하여 일치시킬지 여부 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

위치로 영역을 검게 칠합니다(여기서는 1페이지 상단 근처의 상자).

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- 허용되는 입력 형식: `.pdf`.
- 이 도구는 결과를 직접 반환하는 빠른(동기) 도구입니다.
- 이 도구는 실제 마스킹을 수행합니다: 일치하는 텍스트는 시각적으로 가려지는 것이 아니라 PDF 콘텐츠 스트림에서 제거됩니다.
- 응답의 `found` 필드는 몇 개의 항목이 마스킹되었는지 나타내며, `areas`는 적용된 영역의 수를 나타냅니다.
- 영역 아래의 텍스트와 이미지 내용은 제거됩니다. 영역 안의 텍스트는 페이지에서 삭제되고 그 위치의 이미지 픽셀은 비워집니다. 결과는 다시 열어 검사하며, 영역 안에 추출 가능한 텍스트가 남아 있으면 요청이 실패합니다.
- 단일 요청에서 최대 50개의 항목과 200개의 영역을 마스킹할 수 있습니다. 요청에는 둘 중 적어도 하나가 필요합니다.
