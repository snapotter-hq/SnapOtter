---
description: "Real-ESRGAN으로 비디오를 2배 또는 4배로 확대합니다. 프레임 단위로 처리하며 원본 오디오를 유지합니다."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 080cd7a54255
i18n_hash_version: 2
---

# 비디오 업스케일 {#upscale-video}

비디오를 원래 크기의 2배 또는 4배로 확대합니다. 각 프레임은 [이미지 업스케일](/ko/tools/image/upscale) 도구와 같은 Real-ESRGAN 모델을 거치며, 비디오는 원래 프레임 레이트로 다시 만들어지고 원본 오디오가 그대로 복사됩니다. GPU가 필요합니다.

## 요구 사항 {#requirements}

- 설정 > AI 기능에서 설치하는 Upscale & Enhance AI 기능.
- AI 사이드카에서 사용할 수 있는 NVIDIA GPU. CPU 전용 서버에서는 클립당 몇 시간이 걸리는 작업을 시작하는 대신 도구가 시작을 거부합니다(HTTP 400). 웹 페이지는 업로드하기 전에 이를 알려 줍니다. 이미지 업스케일 도구는 CPU에서도 동작합니다.
- 비디오 업스케일은 항상 서버 자체 사이드카에서 실행되며 [원격 AI 워커](/ko/guide/configuration)에서는 실행되지 않습니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

비디오 파일과 JSON `settings` 필드가 포함된 multipart 폼 데이터를 받습니다.

## Parameters {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | 업스케일 배율. `2` 또는 `4` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limits {#limits}

모든 한도는 환경 변수이며, `0`으로 설정하면 해당 한도가 꺼집니다.

| 변수 | 기본값 | 제한 대상 |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | 클립 길이(초) |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | 디코딩 후 전체 프레임 수 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 출력 프레임별 가로 곱하기 세로(약 4K) |

한도를 넘는 클립은 작업이 시작되기 전에 400을 반환합니다. 작업이 실행되는 동안 프레임은 PNG 파일로 디스크에 저장되므로, 한도를 올릴 때는 임시 디렉터리의 여유 디스크 공간을 고려하세요. `MAX_VIDEO_DURATION_S`와 작업 제한 시간도 계속 적용됩니다.

## Notes {#notes}

- 출력은 원본의 컨테이너와 프레임 레이트를 유지합니다. 모든 오디오 스트림은 다시 인코딩하지 않고 복사되므로 동기화가 어긋나지 않습니다. 자막 및 데이터 스트림은 옮겨지지 않습니다.
- 출력은 8비트 H.264(또는 컨테이너의 기본 코덱)입니다. HDR 및 10비트 소스는 8비트 SDR로 나옵니다.
- 진행 상황은 프레임마다 보고됩니다. 모델은 클립당 한 번 로드되며, 워밍업된 사이드카는 다음 클립을 위해 로드된 상태를 유지합니다.
- 읽을 수 있는 프레임 레이트가 없는 소스는 400을 반환합니다.
