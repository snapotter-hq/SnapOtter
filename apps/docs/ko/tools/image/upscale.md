---
description: "미세한 디테일을 보존하면서 Real-ESRGAN AI 초해상도로 이미지를 2배에서 4배로 업스케일합니다."
i18n_source_hash: 71606aceeb50
i18n_provenance: human
i18n_output_hash: fa938bbdbf5d
i18n_hash_version: 2
---

# 이미지 업스케일 {#image-upscaling}

Real-ESRGAN을 사용한 AI 초해상도 향상입니다. 디테일을 보존하면서 이미지를 2배~4배로 업스케일합니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/image/upscale`

**Processing:** 비동기 (202를 반환하며 SSE를 통해 상태를 확인하려면 `/api/v1/jobs/{jobId}/progress`을 폴링)

**Model bundle:** `upscale-enhance` (5-6 GB)

## 매개변수 {#parameters}

| 매개변수 | 타입 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| file | file | 예 | - | 이미지 파일 (multipart) |
| scale | number | 아니요 | `2` | 업스케일 배율 (예: 2, 3, 4) |
| model | string | 아니요 | `"auto"` | 사용할 모델 (예: `auto`, 특정 모델명) |
| faceEnhance | boolean | 아니요 | `false` | 업스케일 중 얼굴 향상 적용 |
| denoise | number | 아니요 | `0` | 노이즈 감소 강도 (0 = 끔) |
| format | string | 아니요 | `"auto"` | 출력 형식: `auto`, `png`, `jpg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| quality | number | 아니요 | `95` | 출력 품질 (1-100) |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/upscale \
  -F "file=@photo.jpg" \
  -F 'settings={"scale":4,"model":"auto","faceEnhance":true,"format":"png"}'
```

## 응답 {#response}

### 초기 응답 (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 진행 상황 (`/api/v1/jobs/{jobId}/progress`의 SSE) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Upscaling...","percent":60}
```

### 최종 결과 (SSE를 통해) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_4x.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 120000,
    "processedSize": 2400000,
    "width": 4096,
    "height": 4096,
    "method": "realesrgan-x4plus"
  }
}
```

## 참고 사항 {#notes}

- `upscale-enhance` 모델 번들(5-6 GB)이 설치되어 있어야 합니다.
- 사용 가능할 때는 Real-ESRGAN을 사용하며, AI 모델을 사용할 수 없으면 Lanczos 보간으로 폴백합니다.
- GPU가 없는 호스트에서 [`MAX_CPU_UPSCALE_MP`](/ko/guide/configuration#env-max-cpu-upscale-mp)(기본 4 MP)보다 큰 입력은 먼저 CPU 제한이 허용하는 가장 큰 크기로 Lanczos 축소한 다음 업스케일됩니다. 이때 결과에 `inputResizedTo`(`{"width":...,"height":...}`)가 포함됩니다. 축소된 결과가 원본보다 크지 않으면 요청이 거부됩니다.
- `faceEnhance` 옵션은 더 나은 얼굴 품질을 위해 업스케일 중 GFPGAN 얼굴 복원을 적용합니다.
- 브라우저에서 미리 볼 수 없는 출력 형식(HEIC, JXL, TIFF)의 경우 주 출력과 함께 WebP 미리보기가 생성됩니다.
- HEIC/HEIF, RAW, TGA, PSD, EXR, HDR 입력 형식을 자동 디코딩으로 지원합니다.
