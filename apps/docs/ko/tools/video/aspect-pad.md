---
description: "단색 막대, 흐림 채우기 또는 크롭으로 비디오를 소셜 화면비에 맞춥니다."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: a2cbcb52fa3a
i18n_hash_version: 2
---

# Aspect Pad {#aspect-pad}

비디오를 목표 화면비에 맞춥니다. 단색 막대를 추가하거나, 여분의 공간을 비디오의 흐린 복사본으로 채우거나, 프레임을 목표 모양으로 크롭할 수 있습니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

비디오 파일과 JSON `settings` 필드가 포함된 multipart form data를 받습니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | 목표 화면비: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` 또는 `custom` |
| ratioW | integer | No | `1` | 사용자 지정 비율 너비(1-100), `target`이(가) `custom`일 때 사용합니다 |
| ratioH | integer | No | `1` | 사용자 지정 비율 높이(1-100), `target`이(가) `custom`일 때 사용합니다 |
| fill | string | No | `"pad"` | 목표 비율에 도달하는 방법: `pad`, `blur` 또는 `crop` |
| color | string | No | `"#000000"` | `fill`이(가) `pad`일 때 막대의 16진수 색상(예: 검은색은 `"#000000"`) |
| blur | number | No | `20` | `fill`이(가) `blur`일 때 배경의 가우시안 흐림 시그마(2-50) |

## 프리셋 및 채우기 모드 {#presets-and-fill-modes}

네 가지 프리셋이 일반적인 소셜 형식을 지원합니다. 출력은 원본 해상도를 유지하므로 고정 픽셀 크기로 렌더링하지 않고 비디오 주변으로 캔버스가 커지거나 잘립니다.

| 프리셋 | 일반적인 용도 |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, 스토리 |
| `4:5` | Instagram 피드 게시물 |
| `1:1` | 정사각형 피드 게시물 |
| `16:9` | YouTube 및 기타 가로형 비디오 |

다른 모양에는 `target`을(를) `custom`(으)로 설정하고 `ratioW`과(와) `ratioH`을(를) 1에서 100 사이의 정수로 전달하세요. 예를 들어 `ratioW: 21`과(와) `ratioH: 9`은(는) 21:9 울트라와이드 프레임을 만듭니다.

`fill` 설정은 비디오와 목표 비율 사이의 공간을 어떻게 처리할지 결정합니다:

| 모드 | 결과 |
|------|--------|
| `pad` | 프레임을 원래 크기로 유지하고 주변에 `color` 색상의 단색 막대를 추가합니다. |
| `blur` | 프레임을 원래 크기로 유지한 채 비디오를 흐리게 확대한 복사본 위에 올립니다. `blur`은(는) 흐림 강도를 2에서 50 사이로 설정합니다. |
| `crop` | 비디오를 확대해 목표 모양을 채우고 넘치는 부분을 잘라냅니다. 캔버스는 원본 안에 들어가는 가장 큰 목표 비율이므로 크롭으로 비디오가 확대되지는 않습니다. |

예를 들어 가로형 클립을 Instagram 피드 게시물용으로 크롭하려면:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notes {#notes}

- 원본이 이미 목표 비율과 일치하면 추가할 막대가 없으며 출력은 원본 크기를 유지합니다.
- 세로/인물 모드 소셜 미디어 형식(TikTok, Reels, Shorts)에는 `9:16`을(를), Instagram 피드 게시물에는 `4:5`을(를) 사용하세요. 1:1보다 세로 공간이 넓으면서 Reel 전체 높이까지는 필요하지 않을 때 적합합니다.
- 오디오 트랙은 다시 인코딩하지 않고 복사되며 출력은 입력 컨테이너를 유지합니다.
- 단색 대신 흐림 채우기를 원하면 `fill`을(를) `blur`(으)로 설정하세요.
