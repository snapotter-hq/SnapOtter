---
description: "서명을 잉크 영역에 맞게 자르고, 정확한 픽셀 상자 크기로 맞추며, KB 상한 이내로 유지합니다."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 85fc61cd41b5
i18n_hash_version: 2
---

# 양식용 서명 {#signature-for-forms}

서명 사진이나 스캔본을 온라인 양식에 맞는 깔끔하고 알맞은 크기의 이미지로 만듭니다. 이 도구는 스캔본을 임계값으로 잉크와 종이로 나누고, 빈 여백을 잘라내고, 잉크를 선택한 상자 안에 맞춘 다음, 결과를 크기 상한 이내로 압축합니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

이미지 파일과 JSON `settings` 필드가 포함된 멀티파트 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | 서명 상자의 너비(픽셀) |
| height | integer | No | `60` | 서명 상자의 높이(픽셀) |
| background | string | No | `"white"` | `white`은 불투명한 흰색 배경을 유지하고, `transparent`는 잉크만 남기며 출력을 PNG로 고정합니다 |
| format | string | No | `"png"` | `png` 또는 `jpeg`. 투명 배경은 항상 PNG를 반환합니다 |
| maxSizeKb | number | No | `10` | 도구가 반환할 수 있는 최대 파일 크기(KB, 1 KB = 1000바이트), 최대 10240 |
| threshold | integer | No | `180` | 1에서 254 사이의 기준값. 이보다 어두운 픽셀은 잉크로 간주됩니다 |

### 도구가 하는 일 {#what-the-tool-does}

- 투명도를 흰색 위에 합치고, 이미지를 그레이스케일로 변환한 다음 `threshold`에서 임계값 처리를 합니다.
- 잉크 영역을 찾아 주변의 종이를 잘라냅니다.
- 잘라낸 잉크를 늘리지 않고 `width` x `height` 상자 안에 맞추므로 가로세로 비율이 유지됩니다. 상자의 나머지 부분은 흰색 또는 투명으로 남습니다.
- 상자를 줄이지 않고 결과를 `maxSizeKb` 이내로 압축합니다.

## 요청 예시 {#example-request}

140 x 60 상자에 10 KB 미만의 투명 PNG:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo`는 출력에 맞추기 전의 잉크 영역을 보고합니다.
- `formatChanged`는 JPEG 요청이 투명 배경 때문에 PNG로 바뀐 경우 `true`입니다.

## 참고 {#notes}

- `threshold`에서 충분히 어두운 픽셀이 없으면 요청이 `NO_SIGNATURE_INK`로 실패합니다. 임계값을 높이거나 더 진한 스캔본을 업로드하세요.
- 상자를 줄이지 않고는 `maxSizeKb` 이내로 맞출 수 없으면 요청이 `TARGET_SIZE_UNREACHABLE`로 실패합니다. `maxSizeKb`을 높이거나 더 작은 상자를 사용하세요.
- `jpeg` 요청에 `background: "transparent"`를 지정하면 PNG를 반환하고 `formatChanged`를 `true`로 설정합니다.
