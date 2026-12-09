---
description: "CSV 또는 JSON 데이터로 막대, 선, 또는 파이 차트를 만듭니다."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: e53a5b32fbb8
i18n_hash_version: 2
---

# 차트 메이커 {#chart-maker}

CSV 또는 JSON 데이터로 막대, 선, 또는 파이 차트를 만듭니다. 렌더링된 차트의 PNG 이미지를 반환합니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

CSV 또는 JSON 파일과 JSON `settings` 필드가 포함된 multipart form data를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| kind | string | 아니요 | `"bar"` | 차트 유형: `bar`, `line`, `pie` |
| title | string | 아니요 | - | 차트 제목(최대 120자) |
| width | integer | 아니요 | `960` | 차트 너비(픽셀)(320-2048) |
| height | integer | 아니요 | `540` | 차트 높이(픽셀)(240-1536) |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## 참고 사항 {#notes}

- `.csv` 또는 `.json` 파일을 업로드하세요. 데이터 형식은 파일 내용에서 읽으므로 `.json`이라는 이름의 CSV 파일도 계속 처리됩니다.
- 값 열은 행의 절반 이상에 숫자가 있는 가장 오른쪽 열입니다. 맨 오른쪽 열에 음수 값이 있으면 건너뜁니다. 차트 값은 음수가 될 수 없기 때문입니다.
- 레이블 열은 행의 절반 이상에 숫자가 없는 가장 왼쪽 열입니다.
- 모든 열이 숫자인 경우 첫 번째 열은 레이블에, 마지막 열은 값에 사용됩니다.
- 숫자만 있는 단일 열은 행에 1, 2, 3 번호를 붙여 차트로 만듭니다.
- 첫 번째 행의 어떤 셀에도 숫자가 없으면 해당 행을 헤더로 취급합니다.
- JSON 입력은 객체의 배열(`label` 및 `value`가 있으면 사용하고, 없으면 CSV와 같은 방식으로 열을 감지), 이름 대 숫자 객체, 또는 `{"data": [...]}`처럼 하나의 속성으로 감싼 배열일 수 있습니다.
- `"1,200"` 및 `$40`처럼 표시용으로 작성된 숫자도 숫자로 읽습니다.
- 기본적으로 최대 100개의 데이터 포인트이며 `MAX_CHART_DATA_POINTS`로 늘릴 수 있습니다(0은 한도 제거). 모든 값은 0 이상이어야 합니다.
- 입력 형식과 관계없이 출력은 항상 PNG 이미지입니다.
