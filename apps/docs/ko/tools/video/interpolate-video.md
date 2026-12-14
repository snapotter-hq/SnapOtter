---
description: "새 중간 프레임을 생성해 동영상의 프레임 레이트를 높입니다."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 898db9233b23
i18n_hash_version: 2
---

# 비디오 보간 {#interpolate-video}

움직임 추정으로 새 중간 프레임을 생성해 프레임 레이트를 높입니다. 30 fps 클립은 각 프레임을 복제하는 대신 실제 60 fps가 됩니다. CPU를 많이 쓰며 [FPS 변경](/ko/tools/video/change-fps)보다 훨씬 느립니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

동영상 파일과 JSON `settings` 필드가 포함된 multipart 폼 데이터를 받습니다.

## Parameters {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` 는 절대 목표 레이트를 지정합니다. `multiplier` 는 원본 레이트를 곱합니다 |
| fps | number | No | `60` | 목표 프레임 레이트(1-240). `mode` 가 `fps` 일 때 사용합니다 |
| multiplier | number | No | `2` | 원본 레이트 배율. `2` 또는 `4`. `mode` 가 `multiplier` 일 때 사용합니다 |
| quality | string | No | `standard` | `standard` 또는 `high`. `high` 는 움직임 탐색을 넓히고 CPU를 훨씬 더 씁니다 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- 출력은 원본의 컨테이너와 오디오를 유지합니다. 오디오 트랙을 복사하므로 길이와 동기화가 바뀌지 않습니다.
- 움직임 추정은 가림과 급격한 장면 전환에서 약해 가장자리가 번질 수 있습니다. `high` 품질은 더 넓게 탐색하지만 이를 없애지는 않습니다.
- 배율은 읽을 수 있는 원본 프레임 레이트가 필요합니다. 레이트가 없거나 `0/0` 인 파일은 400을 반환하고 목표 레이트를 요청합니다.
- 이 도구는 장시간 작업으로 실행됩니다. 10분짜리 1080p 클립을 2x로 보간하면 여러 분이 걸릴 수 있습니다.
