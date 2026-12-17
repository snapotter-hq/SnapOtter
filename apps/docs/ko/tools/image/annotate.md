---
description: "이미지에 화살표, 도형, 텍스트 설명, 형광펜, 흐림 영역을 그립니다."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: bb057d81033c
i18n_hash_version: 2
---

# 이미지 주석 {#annotate}

이미지에 화살표, 사각형, 원, 선, 텍스트, 자유 곡선, 형광펜, 흐림 영역으로 표시를 남깁니다. 바로 그리기 캔버스가 열리고 기본 도구는 빨간 화살표여서, 스크린샷에 몇 초 만에 주석을 달 수 있습니다.

## 캔버스 사용하기 {#using-the-canvas}

이미지를 업로드하고 도구를 고른 다음, 이미지 위에서 드래그해 그립니다. 캔버스는 이미지 편집기의 그리기 스테이지를 재사용하므로, 적용하기 전까지 객체를 계속 편집할 수 있습니다.

| 도구 | 단축키 | 그려지는 것 |
|------|----------|---------------|
| 화살표 | `A` | 누른 곳에서 뗀 곳까지의 화살표 |
| 사각형 | `R` | 사각형 |
| 원 | `O` 또는 `E` | 타원. Shift를 누르면 정원이 됩니다 |
| 선 | `L` | 직선. Shift를 누르면 반듯한 직선으로 맞춰집니다 |
| 텍스트 | `T` | 클릭한 뒤 입력합니다 |
| 그리기 | `D` | 자유 곡선 |
| 형광펜 | `H` | 반투명한 마커 선 |
| 흐리게 | `B` | 흐림 영역. 민감한 정보를 가릴 때 사용합니다 |
| 선택 | `V` | 배치된 객체를 선택하고 이동하고 크기를 조절합니다 |

실행 취소는 `Ctrl+Z`(macOS에서는 `Cmd+Z`), 다시 실행은 `Ctrl+Shift+Z` 또는 `Ctrl+Y`입니다. `Delete` 또는 `Backspace`를 누르면 선택한 객체가 삭제됩니다. 텍스트 입력란에 입력하는 동안에는 단축키가 무시됩니다.

### 패널 컨트롤 {#panel-controls}

- **색상:** 색상 견본 한 줄과 사용자 지정 색상 선택기. 기본값은 빨간색(`#EF4444`)입니다.
- **도형 채우기:** `Outline`, `Tint`, `Solid`. 사각형과 원에 적용됩니다.
- **선 두께:** 선의 굵기. 기본값은 4 px입니다.
- **글꼴 크기:** 텍스트 도구용입니다.
- **흐림 크기**와 **흐림 강도:** 흐리게 도구용입니다.
- **실행 취소**, **다시 실행**, **선택 삭제**, **모두 지우기**, **화면에 맞춤**.
- **출력 형식:** `Same as original`, PNG, JPEG, WebP, AVIF, TIFF. 손실 형식에는 **품질** 슬라이더가 있습니다.

**주석 적용**은 주석을 하나 이상 그리기 전까지 비활성화되어 있습니다.

### 적용한 뒤 {#after-you-apply}

서버가 원본 이미지의 전체 해상도로 주석을 렌더링하고, 결과는 전후 비교 화면으로 열립니다. **설정 조정**을 클릭하면 객체가 그대로 남아 있는 캔버스로 돌아가 수정한 뒤 다시 적용할 수 있습니다. 도구를 벗어나면 캔버스가 초기화됩니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/annotate`

이미지 `file`과 JSON `settings` 필드가 포함된 multipart 폼 데이터를 받습니다. `file` 파트를 하나 더 보낼 수 있습니다. 이미지 위에 합성되는 투명 PNG입니다([오버레이 모드](#overlay-mode) 참고).

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| annotations | array | 아니요 | `[]` | 순서대로 그려지는 최대 200개의 주석 항목(아래 참고) |
| format | string | 아니요 | `"auto"` | `auto`은 입력 형식을 유지합니다. 그 외에는 `png`, `jpeg`, `jpg`, `webp`, `avif`, `tiff` |
| quality | number | 아니요 | `95` | 손실 형식의 출력 품질(1~100) |

### 주석 항목 {#annotation-items}

좌표와 크기는 원본 이미지의 픽셀 단위입니다.

| 필드 | 유형 | 기본값 | 설명 |
|-------|------|---------|-------------|
| type | string | - | 필수. `arrow`, `rect`, `ellipse`, `line`, `text`, `blur` |
| x, y | number | `0` | 왼쪽 위 모서리(`arrow`와 `line`에서는 시작점, `text`에서는 텍스트 기준점). 0~50000 |
| width, height | number | `100` | 도형 또는 흐림 영역의 크기. 1~50000 |
| x2, y2 | number | - | `arrow`와 `line`의 끝점. 생략하면 끝점은 `x + width`, `y`입니다 |
| points | number[] | - | 좌표의 평면 목록. `arrow`와 `line`에서는 처음 네 값(`x1, y1, x2, y2`)이 다른 위치 필드보다 우선합니다. 최대 2000개 |
| text | string | - | `text` 항목의 텍스트. 최대 1000자 |
| color | string | `"#EF4444"` | 선, 화살표, 텍스트 색상(16진수 형식, `#RRGGBB`) |
| fill | string | - | `rect`와 `ellipse`의 채우기 색상. 생략하면 도형은 테두리만 그려집니다. 화살표에서는 화살촉에만 색이 입혀집니다 |
| strokeWidth | number | `4` | 선 두께(1~100) |
| fontSize | number | `28` | 텍스트 크기(픽셀, 8~300) |
| opacity | number | `1` | `0.05`에서 `1`까지 |
| blurSigma | number | `12` | `blur` 항목의 흐림 강도(1~100) |

## 요청 예시 {#example-request}

화살표, 상자로 둘러싼 영역, 캡션 예시입니다.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

이메일 주소 같은 영역을 흐리게 처리하는 예시입니다.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### 오버레이 모드 {#overlay-mode}

두 번째 `file` 파트로 투명 PNG를 보내면 직접 만든 그리기 레이어를 이미지 위에 합성할 수 있습니다. 오버레이는 이미지 크기에 맞게 늘어나므로 이미지와 가로세로 비율이 같아야 합니다. 웹 캔버스도 이 방식으로 그림을 제출합니다. `annotations`과 함께 사용할 수 있습니다.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## 참고 사항 {#notes}

- 항목은 지정한 순서대로 그려집니다. 먼저 흐림 영역이 원본 픽셀에 적용되고, 그 위에 나머지 항목이 그려집니다. 흐림이 그 위에 놓인 화살표나 텍스트를 뭉개는 일은 없습니다.
- 애니메이션 GIF, WebP, APNG 입력은 모든 프레임을 유지하며, 각 프레임에 같은 주석이 적용됩니다.
- 텍스트는 서버의 기본 산세리프 글꼴을 사용하며 이미지 오른쪽 가장자리에서 줄바꿈됩니다. 지나치게 크게 렌더링될 텍스트는 400 오류로 거부됩니다. 글꼴 크기를 줄이거나 텍스트를 짧게 하세요.
- 흐림은 출력 파일에서 되돌릴 수 없습니다. 가려진 픽셀은 결과에서 복구할 수 없습니다.
- `format`을 `auto`로 설정하면 출력이 입력 형식과 같아집니다. HEIC, RAW, PSD, SVG 입력은 처리 전에 디코딩됩니다.
