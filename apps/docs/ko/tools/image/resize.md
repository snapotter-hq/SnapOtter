---
description: "픽셀, 백분율, 선택한 DPI의 실제 크기 또는 맞춤 모드로 이미지 크기를 조정합니다."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 9b4d0f983e71
i18n_hash_version: 2
---

# 이미지 크기 조정 {#resize}

정확한 픽셀 치수, 선택한 DPI에서 센티미터, 밀리미터 또는 인치 단위의 실제 크기, 백분율 배율 계수, 또는 이미지가 대상 치수에 어떻게 맞춰지는지 제어하는 맞춤 모드를 지정하여 이미지 크기를 조정합니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

이미지 파일과 JSON `settings` 필드가 포함된 multipart form data를 허용합니다.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | number | No | - | `unit`이 `px`일 때 대상 너비(픽셀, 최대 16383), 그렇지 않으면 선택한 단위의 실제 크기 |
| height | number | No | - | `unit`이 `px`일 때 대상 높이(픽셀, 최대 16383), 그렇지 않으면 선택한 단위의 실제 크기 |
| unit | string | No | `"px"` | `width`와 `height`의 단위: `px`, `cm`, `mm` 또는 `in`. 실제 단위는 `dpi`에서 픽셀로 변환되며 `percentage` 또는 `preset`과 함께 사용할 수 없습니다 |
| dpi | integer | No | `300` | 실제 단위를 변환하는 데 사용되고 출력에 기록되는 인쇄 해상도(1~2400) |
| fit | string | No | `"contain"` | 이미지가 치수에 맞춰지는 방식: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | 이미지가 대상보다 작으면 확대 방지 |
| percentage | number | No | - | 백분율로 크기 조정(예: 절반 크기는 50) |
| preset | string | No | - | 아래 목록의 소셜 미디어 캔버스 ID. 너비와 높이를 설정하며 `fit` 기본값을 `cover`로 지정합니다. |
| background | string | No | - | `fit: "contain"`의 여백 색상으로 쓰는 6자리 16진수 색상(예: `"#ffffff"`). 지정하지 않으면 알파를 지원하는 형식은 투명하게 유지되고 JPEG는 검은색으로 채워집니다. |

`width`, `height`, `percentage`, `preset` 중 최소 하나는 제공해야 합니다. 프리셋이 크기를 정하므로 `width`, `height`, `percentage`와 함께 보낼 수 없습니다.

### Fit Modes {#fit-modes}

- **contain** - 종횡비를 유지하며 치수 안에 맞도록 크기 조정(빈 공간이 생길 수 있음)
- **cover** - 종횡비를 유지하며 치수를 덮도록 크기 조정(크롭될 수 있음)
- **fill** - 치수에 정확히 맞도록 늘림(종횡비 무시)
- **inside** - `contain`와 비슷하지만 축소만 하고 확대하지 않음
- **outside** - `cover`와 비슷하지만 축소만 하고 확대하지 않음

### 소셜 미디어 프리셋 {#social-media-presets}

`preset`은 플랫폼 캔버스 이름을 지정하고 정확한 너비와 높이를 제공하므로 픽셀 값을 직접 계산할 필요가 없습니다. 프리셋만 지정하면 크롭으로 캔버스를 채웁니다(`fit: "cover"`). 대신 레터박스를 쓰려면 `fit: "contain"`으로 설정하고, `background`로 여백 색상을 선택하세요. 알 수 없는 프리셋 ID는 API가 거부합니다.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### 실제 크기 {#physical-sizes}

`unit`을 `cm`, `mm` 또는 `in`으로 설정하면 `width`와 `height`를 픽셀 그리드 대신 인쇄 크기로 지정할 수 있습니다. 각 변은 `dpi`에서 `Math.round`로 픽셀로 변환되므로 300 DPI의 3.5cm는 413px가 됩니다. 한 치수를 지정하면 다른 치수는 픽셀 모드와 마찬가지로 원본의 가로세로 비율을 따릅니다.

실제 모드는 16383픽셀 변 제한과 총 픽셀 상한을 보낸 숫자가 아닌 변환된 크기에 적용합니다. DPI를 출력의 밀도 태그에 기록하므로 파일이 요청한 크기로 인쇄됩니다. `dpi`의 기본값은 300이며 1~2400의 정수를 허용합니다.

실제 크기는 `percentage` 또는 `preset`과 함께 사용할 수 없습니다. 또한 애니메이션 APNG, 여러 페이지 TIFF, 밀도 태그를 저장할 수 없는 출력 형식(WebP, GIF, AVIF, JXL)에는 거부됩니다. 먼저 파일을 PNG, JPEG 또는 TIFF로 변환하거나 픽셀 단위로 크기를 조정하세요.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

백분율로 크기 조정:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

인쇄 크기로 크기 조정:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notes {#notes}

- 최대 치수는 각 축에서 16383픽셀입니다(Sharp/libvips 제한).
- 출력 형식은 입력 형식과 일치합니다. HEIC, RAW, PSD, SVG 입력은 처리 전에 자동으로 디코딩됩니다.
- EXIF 방향은 크기 조정 전에 자동으로 적용됩니다.
- `withoutEnlargement` 플래그는 일부 이미지가 이미 대상보다 작을 수 있는 배치 처리에 유용합니다.
