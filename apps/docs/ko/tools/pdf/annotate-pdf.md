---
description: "PDF의 원하는 위치에 텍스트 상자, 사각형, 선을 추가합니다."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: e9883a1998d8
i18n_hash_version: 2
---

# Annotate PDF {#annotate-pdf}

PDF 페이지에 새 텍스트, 사각형, 선을 추가합니다. 앱에서 **Add text and shapes**를 클릭하고 도구를 선택한 다음 페이지 위에서 드래그합니다. 항목을 선택하면 텍스트, 글꼴, 크기, 색상, 채우기 또는 선 두께를 변경할 수 있습니다.

이 도구는 새 콘텐츠만 추가합니다. PDF에 이미 있는 텍스트 편집은 지원되지 않습니다. 기존 텍스트를 제거하려면 [Redact PDF](/ko/tools/pdf/redact-pdf)를 사용하세요.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

PDF 파일과 JSON `settings` 필드가 포함된 multipart 폼 데이터를 받습니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Yes | - | 그릴 1-200개 항목. 각 항목은 `kind`로 `text`, `rect` 또는 `line`를 가지며, 아래의 배치 필드가 추가됩니다 |

모든 항목은 [Sign PDF](/ko/tools/pdf/sign-pdf)와 동일한 페이지 비율을 사용하는 배치 정보를 가집니다:

| Field | Type | Description |
|-------|------|-------------|
| page | integer | 0부터 시작하는 PDF 페이지 인덱스 |
| x, y | number | 표시된 페이지(페이지 회전 및 크롭 박스 적용)에 대한 비율로 나타낸 왼쪽 위 모서리 |
| w, h | number | 페이지에 대한 비율로 나타낸 너비와 높이 |

텍스트 항목 (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | 최대 2000자. 라틴 문자, 숫자, 일반적인 문장 부호만 가능 |
| fontSize | number | `12` | 포인트 단위 크기, 4-144. 상자를 넘치는 텍스트는 맞을 때까지 줄어듭니다 |
| font | string | `"helv"` | `helv` (sans-serif), `tiro` (serif) 또는 `cour` (monospace) |
| bold | boolean | `false` | 굵은 글꼴을 사용합니다 |
| color | string | `"#000000"` | 16진수 색상 |

사각형 항목 (`kind: "rect"`): `color` (윤곽선, 기본값 `#000000`), `fill` (16진수 색상 또는 `null`, 기본값 `null`), `strokeWidth` (포인트, 0-24, 기본값 `2`).

선 항목 (`kind: "line"`): `color`, `strokeWidth` (포인트, 0.25-24, 기본값 `2`), `flip`. 선은 상자의 왼쪽 위 모서리에서 오른쪽 아래로 그어지며, `flip: true`를 쓰면 왼쪽 아래에서 오른쪽 위로 그어집니다.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- 허용되는 입력 형식: `.pdf`.
- 결과를 바로 반환하는 빠른(동기) 도구입니다.
- 항목은 페이지 콘텐츠에 기록되므로 이후 PDF 뷰어에서 편집할 수 없습니다.
- 텍스트는 표준 PDF 글꼴을 사용하므로 서버에 설치된 글꼴에 의존하지 않습니다. 라틴 범위를 벗어난 문자는 400으로 거부됩니다.
- 회전된 페이지와 오프셋된 크롭 박스가 있는 페이지도 처리됩니다. 배치는 뷰어가 보여 주는 페이지에 대한 비율입니다.
