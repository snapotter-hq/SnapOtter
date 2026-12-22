---
description: "전체 REST API 레퍼런스. 도구 엔드포인트, 배치 처리, 파이프라인, 파일 라이브러리, 인증, 팀, 관리 작업."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 1133023115cf
i18n_hash_version: 2
---

# REST API 레퍼런스 {#rest-api-reference}

요청/응답 예제가 포함된 대화형 API 문서는 [http://localhost:1349/api/docs](http://localhost:1349/api/docs)에서 확인할 수 있습니다.

기계 판독 가능 스펙:
- `/api/v1/openapi.yaml` - OpenAPI 3.1 스펙
- `/llms.txt` - LLM 친화적 요약
- `/llms-full.txt` - 전체 LLM 친화적 문서

## 속도 제한 {#rate-limits}

모든 작업은 전역 속도 제한기를 거치므로, 작업 자체에 제한이 없더라도 클라이언트가 윈도를 초과하면 어떤 엔드포인트든 `429`를 반환할 수 있습니다. 자체 제한이 있는 작업은 응답에도 `429`를 표시합니다. `Retry-After` 헤더는 언제 다시 시도할지 알려줍니다.

## 인증 {#authentication}

`AUTH_ENABLED=false`가 아닌 한 모든 엔드포인트는 인증이 필요합니다.

### 세션 토큰 {#session-token}

새로 설치한 경우 아래 도구 호출이 작동하려면 먼저 기본 `admin` 계정의 비밀번호를 변경해야 합니다. [첫 로그인](#first-login)을 참고하세요.

```bash
# Login
curl -X POST http://localhost:1349/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'
# Returns: {"token":"<session-token>"}

# Use token (tool routes are POST multipart)
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <session-token>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

세션은 7일 후 만료됩니다(`SESSION_DURATION_HOURS`로 구성 가능).

### 첫 로그인 {#first-login}

기본 `admin` 계정이 비밀번호를 변경하기 전까지 해당 세션 토큰은 대부분의 엔드포인트(도구 호출과 API 키 생성 포함)에서 오류 코드 `MUST_CHANGE_PASSWORD`와 함께 `403`을 받습니다. 관리자가 비밀번호를 재설정한 계정도 마찬가지입니다. 로그인 응답은 `user.mustChangePassword: true`로 이를 표시합니다. 로그인에서 받은 세션 토큰으로 비밀번호를 변경하세요:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

요청을 보낸 세션은 계속 유효합니다. 해당 계정의 다른 모든 세션은 로그아웃되고 모든 API 키는 폐기됩니다. `SKIP_MUST_CHANGE_PASSWORD=true`를 설정하면 이 요구 사항이 꺼지며, CI와 개발 환경용입니다.

### API 키 {#api-keys}

```bash
# Create a key (returns key once - store it)
curl -X POST http://localhost:1349/api/v1/api-keys \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"my-script"}'
# Returns: {"key":"si_<96 hex chars>","id":"...","name":"my-script"}

# Use the key
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

키는 `si_` 접두사가 붙으며 scrypt 해시로 저장됩니다. 원본 키는 한 번만 표시되며 이후 다시 조회할 수 없습니다.

### 인증 엔드포인트 {#auth-endpoints}

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | 공개 | 로그인, 세션 토큰 획득 |
| `POST` | `/api/auth/logout` | 인증 | 현재 세션 종료 |
| `GET` | `/api/auth/session` | 인증 | 현재 세션 검증 |
| `POST` | `/api/auth/change-password` | 인증 | 본인 비밀번호 변경(다른 모든 세션 + API 키 무효화) |
| `GET` | `/api/auth/users` | 관리자 | 전체 사용자 목록 조회 |
| `POST` | `/api/auth/register` | 관리자(`users:manage`; 제안된 역할 권한) | 새 사용자 생성 |
| `PUT` | `/api/auth/users/:id` | 관리자(`users:manage`; 대상 권한) | 사용자 역할 또는 팀 업데이트 |
| `POST` | `/api/auth/users/:id/reset-password` | 관리자(`users:manage`; 대상 권한) | 사용자 비밀번호 재설정 |
| `DELETE` | `/api/auth/users/:id` | 관리자(`users:manage`; 대상 권한) | 사용자 삭제 |
| `GET` | `/api/v1/config/auth` | 공개 | 인증 활성화 여부와 제공되는 SSO 방식을 확인 |
| `POST` | `/api/auth/mfa/enroll` | 인증 | TOTP MFA 등록 시작. 엔터프라이즈 `mfa` 기능 필요 |
| `POST` | `/api/auth/mfa/verify` | 인증 | TOTP 코드로 MFA 등록 확인 |
| `POST` | `/api/auth/mfa/complete` | 공개 | 대기 중인 MFA 로그인 챌린지 완료 |
| `POST` | `/api/auth/mfa/disable` | 인증 | 현재 사용자의 MFA 비활성화 |
| `POST` | `/api/auth/users/:id/mfa/reset` | 관리자(`users:manage`; 대상 권한) | 사용자의 MFA 재설정 |
| `GET` | `/api/auth/oidc/login` | 공개 | OIDC 활성화 시 OIDC 로그인 시작 |
| `GET` | `/api/auth/oidc/callback` | 공개 | OIDC 인가 콜백 |
| `GET` | `/api/auth/saml/metadata` | 공개 | SAML 활성화 시 SAML SP 메타데이터 XML |
| `GET` | `/api/auth/saml/login` | 공개 | SAML 로그인 시작 |
| `POST` | `/api/auth/saml/callback` | 공개 | SAML 어설션 컨슈머 서비스 |

사용자에 대해 MFA가 활성화되면 `POST /api/auth/login`는 세션 토큰 대신 `{"requiresMfa":true,"mfaToken":"..."}`를 반환합니다. 해당 `mfaToken`와 함께 TOTP 또는 복구 코드를 `/api/auth/mfa/complete`로 전송하세요.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### 권한 {#permissions}

| 권한 | 관리자 | 사용자 |
|-----------|:-----:|:----:|
| 도구 사용 | ✓ | ✓ |
| 본인 파일/파이프라인/API 키 | ✓ | ✓ |
| 전체 사용자의 파일/파이프라인/키 조회 | ✓ | - |
| 설정 쓰기 | ✓ | - |
| 사용자 및 팀 관리 | ✓ | - |
| 브랜딩 관리 | ✓ | - |

## 상태 확인 {#health-check}

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | 공개 | 기본 상태 확인. 200과 함께 `{"status":"healthy","version":"..."}`를 반환하거나, 데이터베이스에 연결할 수 없으면 503과 함께 `{"status":"unhealthy"}`을 반환합니다. |
| `GET` | `/api/v1/readyz` | 공개 | 준비 상태 프로브. PostgreSQL, Redis, 디스크 공간, 그리고 구성된 경우 S3를 확인합니다. 인스턴스가 트래픽을 받으면 안 되는 경우 503을 반환합니다. |
| `GET` | `/api/v1/admin/health` | 관리자(`system:health`) | 가동 시간, 스토리지 모드, 데이터베이스 상태, 큐 상태, GPU 가용성을 포함한 상세 진단. |

## 도구 사용 {#using-tools}

모든 도구는 동일한 패턴을 따릅니다:

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'settings={"width":800,"height":600}'

# Batch (returns ZIP)
curl -X POST http://localhost:1349/api/v1/tools/image/resize/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'settings={"width":800}'
```

`<section>`는 `image`, `video`, `audio`, `pdf`, `files` 중 하나입니다.

- 업로드는 `multipart/form-data`입니다.
- `settings`는 도구별 옵션을 담은 JSON 문자열입니다.
- `clientJobId`은 호출자가 제공하는 진행률 상관 관계를 위한 선택적 폼 필드입니다.
- `fileId`은 기존 파일 라이브러리 항목을 참조하는 선택적 폼 필드입니다. 이 값이 있으면 처리된 출력이 새 버전으로 저장되며 응답에 `savedFileId`가 포함됩니다.
- **빠른 도구**는 보통 200 JSON을 반환합니다: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. 처리된 파일은 `downloadUrl`에서 가져오세요.
- **큐에 들어간 모든 도구**는 장시간 실행되거나 동기 대기 창을 초과하면 202 JSON을 반환할 수 있습니다: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. `Location` 헤더에는 같은 `statusUrl`이 들어 있습니다. 진행률을 보려면 SSE에 연결하거나 [작업 상태](#job-status)를 폴링한 다음, 완료되면 다운로드하세요([진행률 추적](#progress-tracking) 참고).
- **배치** 경로는 제네릭 배치 레지스트리에 등록된 도구의 경우 ZIP 아카이브를 직접 스트리밍하여(`X-Job-Id` 헤더 포함) 반환합니다.

## 도구 레퍼런스 {#tools-reference}

### 변환 프리셋 {#conversion-presets}

공유 카탈로그에는 `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg`, `excel-to-csv`과 같은 121개의 전용 변환 프리셋 엔드포인트가 포함되어 있습니다. 프리셋은 일급 도구 경로입니다:

`POST /api/v1/tools/<section>/<presetId>`

각 프리셋은 출력 형식을 고정하고 `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster`, `convert-spreadsheet`과 같은 기본 도구에 위임합니다. 전체 경로 표와 선택적 설정은 [변환 프리셋](/ko/tools/conversion-presets)을 참고하세요.

압축 프리셋도 같은 방식으로 동작합니다. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb`, `compress-image-to-500kb`는 `compress`를 실행하고, `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb`, `compress-pdf-to-2mb`는 `compress-pdf`를 실행합니다. 각 프리셋은 `mode`를 `targetSize`로 고정하고 `targetSizeKb`를 이름에 들어 있는 크기로 고정합니다. `compress-image-to-*kb` 경로 다섯 개는 더 이상 권장되지 않지만 계속 작동합니다. 대신 `compress`를 `{"mode":"targetSize","targetSizeKb":N}`로 호출하세요.

### 필수 도구 {#essentials}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `resize` | 크기 조정 | `width`, `height`(픽셀 또는 `unit`이 `cm`/`mm`/`in`일 때 실제 크기), `unit`(`px`/`cm`/`mm`/`in`), `dpi`(1-2400, 기본 300), `fit`(cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset`(소셜 미디어 캔버스 ID 23개), `background`(contain용 16진수 여백 색상) |
| `crop` | 자르기 | `left`, `top`, `width`, `height`, `unit`(px/percent) |
| `document-scanner` | 문서 스캔 | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | 회전 및 뒤집기 | `angle`, `horizontal`(bool), `vertical`(bool), `transparent`(bool; PNG/WebP/AVIF/TIFF/JXL만, JPEG/GIF는 검정 유지) |
| `convert` | 변환 | `format`(jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | 압축 | `mode`(quality/targetSize), `quality`(1–100), `targetSizeKb` |
| `signature-for-forms` | 양식용 서명 | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### 최적화 {#optimization}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `optimize-for-web` | 웹용 최적화 | `format`(webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | SVG 최적화 | `precision`(0-8), `multipass`(bool), `removeMetadata`(bool), `pretty`(bool) |
| `strip-metadata` | 메타데이터 제거 | - |
| `edit-metadata` | 메타데이터 편집 | `title`, `description`, `author`, `copyright`, `keywords`, `gps`(lat/lon), `dateTime` |
| `image-dpi` | 이미지 DPI 설정 | `dpi`(1-2400, 프리셋 72/96/150/300/600), `mode`(metadataOnly/resample) |
| `bulk-rename` | 일괄 이름 변경 | `pattern`(`{n}`, `{date}`, `{original}` 지원), `startIndex`, `padding` |
| `image-to-pdf` | 이미지를 PDF로 | `pageSize`(A4/Letter/...), `orientation`, `margin`, `targetSize`({value, unit}) |
| `favicon` | 파비콘 생성기 | `padding`, `backgroundColor`, `borderRadius` - 모든 표준 크기를 생성합니다 |

### 조정 {#adjustments}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `adjust-colors` | 색상 조정 | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect`(none/grayscale/sepia/invert) |
| `sharpening` | 선명하게 하기 | `method`(adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize`(3/5), `denoise`(off/light/medium/strong) |
| `replace-color` | 색상 교체 | `sourceColor`, `targetColor`(교체 색상), `makeTransparent`, `tolerance` |
| `color-blindness` | 색맹 시뮬레이션 | `simulationType`(protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, 기본값 "deuteranomaly") |
| `duotone` | 듀오톤 | `shadow`(hex), `highlight`(hex), `intensity`(0-100) |
| `pixelate` | 픽셀화 | `blockSize`(2-128), `region`(부분 픽셀화를 위한 {left, top, width, height}) |
| `vignette` | 비네트 | `strength`(0.1-1), `color`(hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### AI 도구 {#ai-tools}

모든 AI 도구는 사용자의 하드웨어에서 실행됩니다: 기본적으로 CPU, 지원되는 NVIDIA GPU가 있는 경우 NVIDIA CUDA. VA-API, Quick Sync 또는 OpenCL을 통한 Intel/AMD iGPU 가속은 현재 AI 추론에 지원되지 않습니다. 인터넷 연결이 필요 없습니다.

| 도구 ID | 이름 | AI 모델 | 주요 설정 |
|---------|------|---------|-------------|
| `remove-background` | 배경 제거 | rembg(BiRefNet / U2-Net) | 1단계: `model`, `edgeRefine`(0-3), `decontaminate`. 2단계(`/api/v1/tools/image/remove-background/effects`), `/batch` 및 파이프라인: `backgroundType`(transparent/color/gradient/blur, `/effects`에서는 image 추가), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat`(png/webp/avif) |
| `remove-gif-background` | GIF 배경 제거 | rembg(프레임별) | `model`, `outputFormat`(webp/gif/apng), `backgroundType`(transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity`(0-100), `shadowEnabled`, `shadowOpacity`(0-100), `edgeRefine`(0-3), `decontaminate` |
| `upscale` | 이미지 업스케일 | RealESRGAN | `scale`(2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | 오브젝트 지우개 | LaMa(ONNX) | 마스크는 두 번째 파일 파트로 전송(필드명 `mask`), `format`, `quality` |
| `ocr` | OCR / 텍스트 추출 | Tesseract(빠름); RapidOCR + PP-OCR ONNX(균형 잡힌/최고) | `quality`(빠름/균형/최고), `language`, `enhance` |
| `blur-faces` | 얼굴 / PII 블러 | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | 스마트 자르기 | MediaPipe + Sharp | `mode`(subject/face/trim), `strategy`(attention/entropy), `width`, `height`, `padding`, `facePreset`(closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | 텍스트 워터마크 제거 | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | 제품 사진 마무리 | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | 이미지 향상 | 분석 기반 | `mode`(auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | 얼굴 향상 | GFPGAN / CodeFormer | `model`(gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | AI 색상화 | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | 노이즈 제거 | 계층형 노이즈 제거 | `tier`(quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | 적목 제거 | 얼굴 랜드마크 + 색상 분석 | `sensitivity`, `strength` |
| `restore-photo` | 사진 복원 | 다단계 파이프라인 | `mode`(auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | 여권 사진 | MediaPipe 랜드마크 | 2단계 플로우. 분석은 멀티파트 `file`을 사용하고, 생성은 `countryCode`, `bgColor`, `printLayout`(none/4x6/a4), 랜드마크, 이미지 크기를 담은 JSON을 사용합니다 |
| `content-aware-resize` | 콘텐츠 인식 크기 조정 | 심 카빙(caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | PNG 투명도 수정기 | BiRefNet HR-매팅 | `defringe`(0-100), `outputFormat`(png/webp) |
| `background-replace` | 배경 교체 | rembg(BiRefNet) | `backgroundType`(color/gradient), `color`(hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather`(0-20), `format`(png/webp) |
| `blur-background` | 배경 블러 | rembg(BiRefNet) | `intensity`(1-100), `feather`(0-20), `format`(png/webp) |
| `ai-canvas-expand` | AI 캔버스 확장 | LaMa(아웃페인팅) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft`(px), `tier`(fast/balanced/high), `format`, `quality` |

### 워터마크 및 오버레이 {#watermark-overlay}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `watermark-text` | 텍스트 워터마크 | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | 이미지 워터마크 | `opacity`, `position`, `scale` - 두 번째 파일이 워터마크입니다 |
| `text-overlay` | 텍스트 오버레이 | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | 이미지 합성 | `x`, `y`, `opacity`, `blend` - 두 번째 파일이 위에 레이어링됩니다 |
| `meme-generator` | 밈 생성기 | `templateId`, `textLayout`(top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes`([{id, text}]), `fontFamily`(anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. 템플릿 모드(`templateId`를 담은 JSON 본문) 또는 커스텀 이미지 모드(파일을 담은 멀티파트)를 지원합니다. |
| `annotate` | 주석 추가 | 투명 PNG 오버레이 `file`(선택적 두 번째 파일) 또는 선언형 `annotations`(`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format`(auto/png/jpeg/webp/avif/tiff), `quality`(1-100) |

### 유틸리티 {#utilities}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `info` | 이미지 정보 | - (너비, 높이, 형식, 크기, 채널, hasAlpha, DPI, EXIF 반환) |
| `compare` | 이미지 비교 | `mode`(side-by-side/overlay/diff), `diffThreshold` - 두 번째 파일이 비교 대상입니다 |
| `find-duplicates` | 중복 찾기 | `threshold`(지각적 해시 거리, 기본값 8) - 다중 파일 |
| `color-palette` | 색상 팔레트 | `count`(주요 색상 개수), `format`(hex/rgb) |
| `qr-generate` | QR 코드 생성기 | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo`(선택적 파일) |
| `barcode-read` | 바코드 리더 | - (QR, EAN, Code128, DataMatrix 등을 자동 감지) |
| `image-to-base64` | 이미지를 Base64로 | `format`(data-uri/plain), `mimeType` |
| `html-to-image` | HTML을 이미지로 | `url`, `format`(png/jpg/webp), `quality`, `fullPage`, `devicePreset`(desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | 히스토그램 | `scale`(linear/log) - RGB 히스토그램 차트 + 채널별 통계 반환 |
| `lqip-placeholder` | LQIP 플레이스홀더 | `width`(4-64), `blur`, `strategy`(blur/pixelate/solid), `format`(webp/png/jpeg), `quality` |
| `barcode-generate` | 바코드 생성기 | `text`, `type`(code128/ean13/upca/code39/itf14/datamatrix), `scale`(1-8), `includeText`(bool). JSON 본문, 파일 업로드 없음. |
| `aspect-ratio-calculator` | 화면 비율 계산기 | `width`, `height`, `newWidth`, `newHeight`, `round`(bool). JSON 본문, 파일 업로드 없음. 빠진 값을 반환합니다. |

### 레이아웃 및 합성 {#layout-composition}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `collage` | 콜라주 / 그리드 | `template`, `gap`, `backgroundColor`, `borderRadius` - 다중 파일 |
| `stitch` | 이어붙이기 / 결합 | `direction`(horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - 다중 파일 |
| `split` | 이미지 분할 | `mode`(grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | 사진 추출 | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | 테두리 및 프레임 | `width`, `color`, `style`(solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | 스크린샷 꾸미기 | `backgroundType`(solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame`(none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset`(none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | 목업 생성기 | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | 원형 자르기 | `zoom`(1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background`(transparent/hex), `outputSize` |
| `rounded-crop` | 둥근 모서리 크롭 | `shape`(rounded-square/squircle), `cornerRadius`(0-50, 짧은 변 기준 백분율), `zoom`(1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background`(transparent/hex), `outputSize` |
| `image-pad` | 이미지 패딩 | `target`(16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background`(color/transparent/blur), `color`(hex), `padding`(0-50%) |
| `sprite-sheet` | 스프라이트 시트 | `columns`(1-16), `padding`, `background`(hex), `format`(png/webp/jpeg), `quality` - 다중 파일(2-64개 이미지) |

### 형식 및 변환 {#format-conversion}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `svg-to-raster` | SVG를 래스터로 | `format`(png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | 이미지를 SVG로 | `colorMode`(bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode`(none/polygon/spline) |
| `gif-tools` | GIF 도구 | `mode`(resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors`(2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode`(single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat`(png/webp), `angle`(90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | GIF/WebP 변환기 | `quality`(1-100), `lossless`(bool), `resizePercent`(10-100) |

### 비디오 도구 {#video-tools}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `convert-video` | 비디오 변환 | `format`(mp4/mov/webm/avi/mkv), `quality`(high/balanced/small) |
| `compress-video` | 비디오 압축 | `mode`(quality/targetSize), `quality`(light/balanced/strong), `resolution`(original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | 비디오 자르기 | `mode`(range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise`(bool, 프레임 단위 정밀 컷) |
| `mute-video` | 비디오 음소거 | - |
| `video-to-gif` | 비디오를 GIF로 | `fps`(1-30), `width`, `startS`, `durationS`(최대 60초) |
| `resize-video` | 비디오 크기 조정 | `width`, `height`, `preset`(custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | 비디오 자르기(크롭) | `width`, `height`, `x`, `y` |
| `rotate-video` | 비디오 회전 | `transform`(cw90/ccw90/180/hflip/vflip) |
| `change-fps` | FPS 변경 | `fps`(1-120) |
| `interpolate-video` | 비디오 보간 | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | 비디오 업스케일 | `scale` (2/4) |
| `video-color` | 비디오 색상 | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | 비디오 속도 | `factor`(0.25-4), `keepPitch`(bool) |
| `reverse-video` | 비디오 역재생 | - (기본 최대 5분, `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | 오디오 정규화 | - (EBU R128) |
| `aspect-pad` | 화면비 패딩 | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | 블러 패딩 | `target`(16:9/9:16/1:1/4:3/3:4), `blur`(2-50) |
| `watermark-video` | 비디오 워터마크 | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | 비디오 안정화 | `smoothing`(5-60, 프레임 단위) |
| `gif-to-video` | GIF를 비디오로 | `format`(mp4/webm/mov) |
| `video-to-webp` | 비디오를 WebP로 | `fps`, `width`, `quality`, `loop`(bool) |
| `video-to-avif` | 동영상을 AVIF로 | `fps`(1-30), `width`(64-1280), `startS`, `durationS`(최대 60초), `quality`(1-100), `loop`(bool) |
| `video-to-frames` | 비디오를 프레임으로 | `mode`(all/nth/timestamps), `n`, `timestamps`, `format`(png/jpg) |
| `merge-videos` | 비디오 병합 | - (다중 파일, 첫 번째 비디오의 해상도로 정규화됨) |
| `replace-audio` | 오디오 교체 | - (비디오 + 오디오 파일, 두 개 파일) |
| `burn-subtitles` | 자막 굽기 | `fontSize`(8-72) - 비디오 + 자막 파일 |
| `embed-subtitles` | 자막 임베드 | `language`(ISO 639-2/B 코드) - 비디오 + 자막 파일 |
| `extract-subtitles` | 자막 추출 | - (SRT 출력) |
| `convert-subtitles` | 자막 변환 | `format`(srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | 이미지를 비디오로 | `secondsPerImage`(0.5-10), `resolution`(1080p/720p/square), `fps` - 다중 파일 |
| `video-metadata` | 비디오 메타데이터 정리 | - |
| `auto-subtitles` | 자동 자막(AI) | `language`(auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format`(srt/vtt) |
| `extract-audio` | 오디오 추출 | `format`(mp3/wav/m4a/ogg) |

### 오디오 도구 {#audio-tools}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `convert-audio` | 오디오 변환 | `format`(mp3/wav/ogg/flac/m4a), `mode`(bitrate/targetSize), `bitrateKbps`(32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | 오디오 자르기 | `mode`(range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | 볼륨 조정 | `gainDb`(-30 ~ 30) |
| `normalize-audio` | 오디오 정규화 | - (EBU R128, -16 LUFS) |
| `fade-audio` | 오디오 페이드 | `fadeInS`(0-30), `fadeOutS`(0-30); 둘 중 적어도 하나는 0보다 커야 합니다 |
| `reverse-audio` | 오디오 역재생 | - |
| `audio-speed` | 오디오 속도 | `factor`(0.25-4) |
| `pitch-shift` | 피치 시프트 | `semitones`(-12 ~ 12) |
| `audio-channels` | 오디오 채널 | `mode`(stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | 무음 제거 | `thresholdDb`(-80 ~ -20), `minSilenceS`(0.1-5) |
| `noise-reduction` | 노이즈 감소 | `strength`(light/medium/strong) |
| `merge-audio` | 오디오 병합 | `format`(mp3/wav/flac/m4a) - 다중 파일 |
| `split-audio` | 오디오 분할 | `mode`(time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | 벨소리 제작기 | `startS`, `durationS`(1-30) |
| `waveform-image` | 파형 이미지 | `width`, `height`, `color`(hex) |
| `waveform-to-audio` | 파형에서 오디오로 | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | 오디오 메타데이터 | `strip`(bool), `title`, `artist`, `album` |
| `transcribe-audio` | 오디오 전사(AI) | `language`(auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat`(txt/srt/vtt) |
| `stem-separation` | 스템 분리(AI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### 문서 도구 {#document-tools}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `merge-pdf` | PDF 병합 | - (다중 파일, 최대 20개 PDF) |
| `split-pdf` | PDF 분할 | `mode`(range/every), `range`, `everyN`(1-500) |
| `compress-pdf` | PDF 압축 | `mode`(quality/targetSize), `quality`(1-100), `targetSizeKb` |
| `rotate-pdf` | PDF 회전 | `angle`(90/180/270), `range`(페이지 범위) |
| `extract-pages` | 페이지 추출 | `range`(qpdf 구문, 예: "1-5,8,10-z") |
| `remove-pages` | 페이지 제거 | `pages`(제거할 qpdf 범위) |
| `organize-pdf` | PDF 정리 | `order`(qpdf 페이지 순서, 예: "3,1,2,5-z") |
| `multi-tool-pdf` | PDF 멀티 도구 | `items`(페이지 계획, `[{doc, page, rot}]`, 최대 1200페이지), `pageCounts` - 다중 파일(최대 20개 PDF) |
| `protect-pdf` | PDF 보호 | `userPassword`, `ownerPassword`(AES-256) |
| `unlock-pdf` | PDF 잠금 해제 | `password` |
| `repair-pdf` | PDF 복구 | - |
| `linearize-pdf` | PDF 웹 최적화 | - (빠른 웹 뷰잉을 위한 선형화) |
| `grayscale-pdf` | PDF 흑백화 | - |
| `pdfa-convert` | PDF/A 변환 | - (보존용 PDF/A-2) |
| `crop-pdf` | PDF 자르기 | `mode`(uniform/sides/region), `margin`(0-2000 포인트), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | PDF 페이지 크기 조정 | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet`(2/3/4/8/9/12/16), `border`(기본값: true), `margin`(포인트, 0-72, 기본값 0) |
| `booklet-pdf` | 소책자 PDF | `perSheet`(2/4/6/8) |
| `watermark-pdf` | PDF 워터마크 | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | PDF 페이지 번호 | `position`(bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | PDF 병합(플래튼) | - (양식과 주석을 굽습니다) |
| `fill-pdf-form` | PDF 양식 작성 | `fields` (object), `flatten` (bool) |
| `redact-pdf` | PDF 검정 처리 | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | PDF 주석 | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | PDF `file`(암호화된 경우 `password` 포함) 또는 편집기 `sessionId`, 그리고 `ops` 편집 문서 JSON을 사용하는 커스텀 멀티파트 경로 |
| `sign-pdf` | PDF 서명 | PDF `file`, 서명 파일 `sig0`, `sig1`, `placements` JSON 배열을 사용하는 커스텀 멀티파트 경로 |
| `pdf-to-text` | PDF를 텍스트로 | - |
| `pdf-to-excel` | PDF를 Excel로 | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF를 Word로 | - |
| `extract-pdf-images` | PDF에서 이미지 추출 | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF를 Markdown으로 | - (`.md` 파일 출력) |
| `pdf-metadata` | PDF 메타데이터 | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | 문서 변환 | `format`(docx/odt/rtf/txt) |
| `convert-presentation` | 프레젠테이션 변환 | `format`(pptx/odp) |
| `convert-spreadsheet` | 스프레드시트 변환 | `format`(xlsx/ods/csv) |
| `excel-to-pdf` | Excel을 PDF로 | - |
| `word-to-pdf` | Word를 PDF로 | - |
| `unlock-office` | Office 파일 잠금 해제 | `password` (선택 사항) |
| `powerpoint-to-pdf` | PowerPoint를 PDF로 | - |
| `html-to-pdf` | HTML을 PDF로 | - (원격 리소스 비활성화) |
| `docx-to-markdown` | Word에서 Markdown으로 | - (문서에 이미지가 있으면 ZIP) |
| `markdown-to-docx` | Markdown을 Word로 | - |
| `markdown-to-html` | Markdown을 HTML로 | - |
| `markdown-to-pdf` | Markdown을 PDF로 | - (원격 리소스 비활성화) |
| `epub-convert` | EPUB 변환 | `format`(pdf/docx/html/md) |
| `to-epub` | EPUB으로 변환 | - (.docx, .md, .html, .txt 허용) |
| `ocr-pdf` | PDF OCR(AI) | `quality`(fast/balanced/best), `language`(auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF를 이미지로 | `pages`(all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF를 JPG로 | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF를 PNG로 | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF를 TIFF로 | `pages`, `dpi`, `quality`, `colorMode` |

### 파일 도구 {#file-tools}

| 도구 ID | 이름 | 주요 설정 |
|---------|------|-------------|
| `chart-maker` | 차트 제작기 | `kind`(bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV를 Excel로 | `sheet`(XLSX 입력용 워크시트 번호) - 양방향 |
| `csv-json` | CSV를 JSON으로 | `pretty`(bool) - 양방향 |
| `csv-to-sql` | CSV / Excel에서 SQL로 | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (XLSX 워크시트) |
| `json-xml` | JSON을 XML로 | `pretty`(bool) - 양방향 |
| `split-csv` | CSV 분할 | `rowsPerFile`(1-1000000), `keepHeader`(bool) |
| `merge-csvs` | CSV 병합 | - (다중 파일, 일치하는 열) |
| `merge-text` | 텍스트 파일 병합 | `separator`(blank-line/rule/filename-heading) - 다중 파일, 2-50개 파일 |
| `yaml-json` | YAML / JSON | - (양방향) |
| `xml-to-csv` | XML을 CSV로 | - (반복 요소 자동 탐지) |
| `convert-font` | 글꼴 변환 | `format` (ttf, otf, woff, woff2) |
| `convert-case` | 대소문자 변환 | `text`, `mode`(upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale`(BCP 47 태그). JSON 본문, 파일 업로드 없음. 변환된 텍스트를 반환합니다. |
| `proportion-calculator` | 비례식 계산기 | `a`, `b`, `c`, `mode`(direct/inverse). JSON 본문, 파일 업로드 없음. 빠진 값을 반환합니다. |
| `base64` | Base64 인코딩 / 디코딩 | `text`, `mode`(encode/decode), `urlSafe`(bool). JSON 본문, 파일 업로드 없음. 변환된 텍스트를 반환합니다. |
| `excel-to-csv` | Excel을 CSV로 | `convert-spreadsheet`로 지원되는 전용 변환 프리셋 |
| `otf-to-ttf` | OTF을 TTF로 | `convert-font`로 지원되는 전용 변환 프리셋 |
| `woff-to-ttf` | WOFF을 TTF로 | `convert-font`로 지원되는 전용 변환 프리셋 |
| `woff2-to-ttf` | WOFF2을 TTF로 | `convert-font`로 지원되는 전용 변환 프리셋 |
| `ttf-to-woff2` | TTF을 WOFF2로 | `convert-font`로 지원되는 전용 변환 프리셋 |
| `create-zip` | ZIP 생성 | - (다중 파일, 2-50개 파일) |
| `extract-zip` | ZIP 추출 | - (봄 보호) |

### HTML을 이미지로 {#html-to-image}

웹페이지를 이미지로 캡처합니다. 다른 도구와 달리 이 엔드포인트는 멀티파트 폼 데이터 대신 `application/json`를 허용합니다(파일 업로드 불필요).

**엔드포인트:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| 매개변수 | 유형 | 기본값 | 설명 |
|-----------|------|---------|-------------|
| `url` | string | (필수) | 캡처할 URL(http/https만) |
| `format` | string | `"png"` | 출력 형식: `jpg`, `png`, `webp` |
| `quality` | number | `90` | 품질 1-100(JPG/WebP만) |
| `fullPage` | boolean | `false` | 전체 스크롤 페이지 캡처 |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | 커스텀 뷰포트 너비 320-3840 |
| `viewportHeight` | number | `720` | 커스텀 뷰포트 높이 320-2160 |
| `clientJobId` | string | (자동 생성) | 직접 지정하는 작업 ID로, 응답이 오기 전에 진행 상황 스트림을 열 수 있습니다 |

**예시:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**응답:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

캡처는 대기열 작업으로 실행됩니다. 동기 대기 시간 안에 끝나면 위의 결과를 `200`으로 받습니다. 더 오래 걸리는 캡처는 `{"jobId":"...","async":true}`와 함께 `202`를 반환합니다. [진행 상황 추적](#progress-tracking)에 설명된 대로 추적하세요. 2.3.0까지 이 엔드포인트는 항상 완료를 기다린 뒤 `200`을 반환했으므로, `200`만 처리하는 스크립트는 `202`도 처리해야 합니다.

### 도구 하위 경로 {#tool-sub-routes}

일부 도구는 표준 `POST /api/v1/tools/<section>/<toolId>` 외에 추가 엔드포인트를 노출합니다:

| 메서드 | 경로 | 설명 |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | 인기 도구 ID를 반환하며, 사용 데이터가 부족할 때 큐레이션된 기본 목록으로 대체 |
| `POST` | `/api/v1/tools/image/remove-background/effects` | AI 재실행 없이 배경 효과(color/gradient/blur/shadow) 적용. 초기 제거에서 캐시된 마스크를 사용합니다. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | 이미지에서 기존 EXIF/IPTC/XMP 메타데이터 읽기 |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | 제거 전 메타데이터 필드 확인 |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | 1단계: AI 얼굴 감지 + 배경 제거. 얼굴 랜드마크와 캐시된 데이터를 반환합니다. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | 2단계: 캐시된 분석을 사용해 자르기, 크기 조정, 타일링. AI 재실행 없음. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | GIF 메타데이터 획득(프레임 수, 크기, 재생 시간) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | PDF 메타데이터 획득(페이지 수, 크기) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | 특정 PDF 페이지의 미리보기 생성 |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | 전용 JPG 프리셋용 PDF 메타데이터 획득 |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | JPG 프리셋 PDF 페이지 미리보기 생성 |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | 전용 PNG 프리셋용 PDF 메타데이터 획득 |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | PNG 프리셋 PDF 페이지 미리보기 생성 |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | 전용 TIFF 프리셋용 PDF 메타데이터 획득 |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | TIFF 프리셋 PDF 페이지 미리보기 생성 |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | 여러 SVG를 래스터로 일괄 변환 |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | 이미지 품질 분석 및 향상 권장 사항 반환 |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | 실시간 매개변수 조정을 위한 경량 미리보기. 크기 헤더가 포함된 최적화된 이미지를 반환합니다. |

## 배치 처리 {#batch-processing}

제네릭 배치 지원 도구를 여러 파일에 한 번에 적용합니다. ZIP 아카이브를 반환합니다. PDF 서명 및 PDF를 이미지로 변환하는 프리셋 경로와 같은 커스텀 다중 파일 또는 다단계 경로는 제네릭 `/batch` 경로 대신 자체 엔드포인트 계약을 사용합니다.

`ocr-pdf` 도구는 이 제네릭 `/batch` 경로를 지원합니다.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

동시성은 `CONCURRENT_JOBS`로 제어됩니다(기본값: CPU 코어에서 자동 감지). `MAX_BATCH_SIZE`은 배치당 파일 수를 제한합니다(기본값: 100; 무제한은 0으로 설정).

## 파이프라인 {#pipelines}

### 파이프라인 실행 {#execute-a-pipeline}

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/pipeline/execute \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'pipeline={"steps":[
    {"toolId":"resize","settings":{"width":1200}},
    {"toolId":"compress","settings":{"quality":80}},
    {"toolId":"watermark-text","settings":{"text":"© 2025"}}
  ]}'

# Batch (multiple files → ZIP)
curl -X POST http://localhost:1349/api/v1/pipeline/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'pipeline={"steps":[{"toolId":"resize","settings":{"width":800}}]}'
```

각 단계의 출력은 다음 단계의 입력이 됩니다. 파이프라인은 기본적으로 20단계를 허용하며 `MAX_PIPELINE_STEPS`로 구성할 수 있습니다. `MAX_PIPELINE_STEPS=0`로 설정하면 제한이 제거됩니다.

### 파이프라인 저장 및 관리 {#save-and-manage-pipelines}

| 메서드 | 경로 | 설명 |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | 이름이 지정된 파이프라인 저장(`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | 저장된 파이프라인 목록(관리자는 전체, 사용자는 본인 것 조회) |
| `GET` | `/api/v1/pipeline/:id` | 저장된 파이프라인 읽기(소유자, 관리자 또는 소유자가 없는 레거시 파이프라인) |
| `PUT` | `/api/v1/pipeline/:id` | 파이프라인의 이름, 설명, 단계 업데이트(소유자 또는 관리자) |
| `DELETE` | `/api/v1/pipeline/:id` | 삭제(소유자 또는 관리자) |
| `GET` | `/api/v1/pipeline/tools` | 파이프라인 단계에 유효한 도구 ID 목록(도구에 카탈로그 메타데이터가 있으면 이름, 모달리티, 허용되는 입력 포함) |

## 진행률 추적 {#progress-tracking}

장시간 실행 작업, 큐에 들어간 도구, 배치 작업, 파이프라인은 Server-Sent Events를 통해 실시간 진행률을 발행합니다. 이 스트림은 다른 엔드포인트와 마찬가지로 인증이 필요합니다. `Authorization` 헤더에 세션 토큰이나 API 키를 보내세요(브라우저는 세션 쿠키를 사용할 수 있습니다). 작업 소유자, `files:all` 권한이 있는 사용자, 그리고 기능 설치 작업의 경우 `features:manage` 권한이 있는 사용자만 읽을 수 있습니다. 그 밖의 호출자는 `404`를 받습니다.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

이벤트 형식:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

일부 파일이 완료된 뒤 배치가 취소되면 워커는 완료된 파일을 패키징하고 부분 ZIP을 `result`에 담은 종료 프레임 `status: "completed"`로 스트림을 닫습니다. 같은 작업은 `GET /api/v1/jobs/:jobId`에서 `status: "canceled"`로 조회됩니다. 이 차이는 의도된 것입니다. 스트림은 completed 용어를 재사용해 종료 결과를 기다리는 클라이언트가 생성된 결과를 그대로 내려받게 하고, 작업 엔드포인트만이 취소된 배치와 끝까지 실행된 배치를 구분합니다. `completed` 프레임은 "완료되었으니 `result`가 있으면 내려받으세요"로 해석하고, "모든 파일이 완료됨"으로 해석하지 마세요.

`POST /api/v1/jobs/:jobId/cancel`로 큐에 들어갔거나 실행 중인 작업의 취소를 요청할 수 있습니다. 응답은 `{"canceled":true|false}`입니다.

### 작업 상태 {#job-status}

`GET /api/v1/jobs/:jobId`는 연결을 열어 두지 않고 작업의 저장된 상태를 반환합니다. `202` 응답 후에 폴링하거나 스트림이 끊겼을 때 대안으로 사용하세요. 접근 규칙은 진행률 스트림과 같습니다.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status`는 `queued`, `processing`, `completed`, `failed`, `canceled` 중 하나입니다. 실패한 작업에는 `error.message`가 포함되며, 있는 경우 `error.code`도 포함됩니다. 취소된 작업도 완료된 파일의 ZIP처럼 부분적인 `result`를 가질 수 있으므로, `result`가 있으면 항상 읽으세요. 진행률 스트림은 같은 작업을 같은 `result`와 함께 `status: "completed"`로 보고합니다([진행률 추적](#progress-tracking) 참조). 배치가 취소되었는지 알아야 할 때는 스트림이 아니라 여기에서 `status`를 읽으세요.

## 서명 전달 {#signature-handoff}

`sign-pdf` 도구는 전화기에서 서명을 받을 수 있습니다. 서명 작업을 위한 핸드오프 세션을 만들고, `/sign/<token>`을 QR 코드로 렌더링하고, 전화기가 PNG를 업로드할 때까지 폴링합니다. 데스크톱 경로에는 세션 토큰이 필요합니다. 두 개의 공개 경로는 핸드오프 토큰만 사용합니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | 인증 | `jobId`에서 세션을 만듭니다. `201`을 사용하여 세션 ID, 토큰, 모바일 경로 및 만료를 반환합니다. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | 인증 | 세션을 확인하세요. pending 상태 또는 서명과 함께 ready을 반환합니다. 동일한 작업을 확인하는 작성자만 읽을 수 있습니다. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | 공개 | 전화가 링크를 확인합니다. pending 또는 used 상태와 만료를 반환합니다. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | 공개 | 최대 1MB의 PNG 서명 1개를 업로드하세요. `{"ok":true}`을 반환합니다. |

토큰은 전화기가 얻는 전체 기능입니다. 한 번만 유효하고 5분 후에 만료되며 문서, 작업 행 또는 사용자 데이터에 도달하지 않습니다. 링크는 하나의 업로드를 허용합니다. 서명을 찾은 첫 번째 폴링에서는 서명을 사용합니다. `404`은 링크가 존재하지 않았음을 의미하고, `409`은 이미 사용되었음을 의미하며, `410`는 링크가 만료되었음을 의미합니다. PNG가 아닌 업로드는 `415`을 받고, 누락되거나 유효하지 않은 이미지는 `400`를 받고, 1MB를 초과하는 업로드는 `413`를 받습니다. 이러한 경로는 경로당 속도 제한을 설정하지 않습니다. 글로벌 리미터는 여전히 적용됩니다.

```bash
# Desktop: create the session, then poll it
curl -X POST http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<signing-job-id>"}'

curl "http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff/<sessionId>?jobId=<signing-job-id>" \
  -H "Authorization: Bearer <token>"

# Phone: upload the captured signature to the public link
curl -X POST http://localhost:1349/api/v1/sign-pdf-handoff/<token>/signature \
  -F "file=@signature.png"
```


## PDF Editor {#pdf-editor}

[PDF Editor](/ko/guide/pdf-editor)는 편집 문서를 기반으로 동작합니다. 편집 문서는 페이지 순서와 모든 변경 사항을 나열한 JSON 객체 하나입니다. 서버가 이를 PDF에 적용하고 결과를 반환합니다. 웹 편집기가 사용하는 것과 같은 경로를 쓸 수 있습니다. 모든 경로는 다른 도구와 같은 인증이 필요하며 `/api/v1/tools/pdf/edit-pdf` 아래에 있습니다.

이미지, 삽입 PDF, 인증서가 없는 일회성 편집이라면 세션을 건너뛰고 `file`과 `ops`를 한 번의 요청으로 `POST /api/v1/tools/pdf/edit-pdf`에 보내세요.

### 세션 흐름 {#pdf-editor-session-flow}

아래 경로는 `/api/v1/tools/pdf/edit-pdf`를 기준으로 한 상대 경로입니다.

| 메서드 | 경로 | 설명 |
|--------|------|-------------|
| `POST` | `/session` | 멀티파트 `file`, 선택 사항인 `password`와 `fileId`(라이브러리 파일). 처음 몇 페이지의 페이지, 텍스트 범위, 주석, 양식 필드, 개요를 담은 `{"sessionId", "inspect"}`를 반환합니다. 큰 파일은 `jobId`와 함께 `202`를 반환하며, 작업이 끝나면 `/session/:id/inspect-result/:jobId`에서 같은 본문을 읽습니다. |
| `GET` | `/session/:id/inspect?from=0&to=19` | 0부터 시작하는 범위의 페이지 상세 정보이며, 호출 한 번에 최대 20페이지입니다. |
| `POST` | `/session/:id/assets` | 멀티파트로 `kind`를 먼저, 그다음 `file`을 보냅니다. `kind`는 `image`, `pdf`(삽입할 페이지), `cert`(`.p12` 또는 `.pfx`, 최대 100 KB), `attachment` 중 하나입니다. `{"assetId"}`를 반환하며, `pdf`는 `inspect`도 함께 반환합니다. 편집 문서에서 이 id를 참조하세요. |
| `GET` | `/session/:id/signatures` | 파일에 이미 들어 있는 디지털 서명: 서명자, 시간, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted`는 항상 `false`이며 온라인으로 확인하지 않습니다. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. OCR을 실행하고, 세션의 PDF를 검색 가능한 결과로 바꾼 뒤 `{"ocr", "inspect"}`를 반환합니다. |
| `GET` | `/session/:id/source` | 세션의 현재 PDF입니다(비밀번호를 제공했다면 복호화된 상태). |
| `GET` | `/fonts/:fontId/:style` | 편집기에 포함된 글꼴 파일입니다. |
| `POST` | `/` | 저장: `sessionId`(또는 `file`과 `password`), `ops`, 선택 사항으로 `clientJobId`, `fileId`, `saveMode`. 일반 도구 페이로드에 `warnings`, `replaceSkipped`, `readOnlyFilled`를 더해 반환합니다. 오래 걸리는 저장은 `202`를 반환하며 같은 필드가 작업의 완료 `result`에 담겨 도착합니다. |
| `DELETE` | `/session/:id` | 세션을 끝내고 파일을 제거합니다. |

세션은 만든 사용자에게 속하며, `PDF_EDITOR_SESSION_TTL_HOURS` 동안 활동이 없으면 만료됩니다. 세션, 검사, OCR, 서명 호출은 `MAX_AI_JOBS_PER_USER`에 포함되므로 한 번에 하나씩 실행하세요. 문제가 있을 때 경로가 반환하는 내용은 [PDF 편집기 오류 코드](/ko/api/errors#pdf-editor-codes)를 참조하세요.

```bash
# 1. Open a session
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf/session \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf"
# {"sessionId":"<id>","inspect":{...}}

# 2. Save edits
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "sessionId=<id>" \
  -F "ops=<edit.json"

# 3. Close the session
curl -X DELETE http://localhost:1349/api/v1/tools/pdf/edit-pdf/session/<id> \
  -H "Authorization: Bearer si_your-api-key"
```

### 편집 문서 {#pdf-editor-ops}

서버는 `packages/shared/src/pdf-editor/ops.ts`의 스키마(`editDocumentSchema`)로 `ops`를 검증하며, 오류가 있으면 `400`과 `INVALID_OPS` 코드, 처음 발견한 문제를 알려 주는 `details` 문자열로 응답합니다. 선택 필드는 기본값을 사용합니다.

| 필드 | 내용 |
|-------|----------|
| `version` | 항상 `1`입니다. |
| `pages` | 출력 페이지 목록이며 순서대로 나열합니다. 각 항목은 고유한 `id`와 `0`, `90`, `180`, `270` 중 하나인 `rotate`를 가지며, 다음 중 하나입니다. `{"kind":"source","source":"base","index":N}`(세션 PDF의 N번째 페이지, 0부터 시작. 또는 `source`를 삽입 PDF의 에셋 id로 설정), `{"kind":"blank","width","height"}`(포인트 단위), `{"kind":"image","assetId","width","height"}`. 선택 사항인 `cropBox`로 자르기를 지정합니다. 목록에서 빠진 원본 페이지는 삭제됩니다. |
| `objects` | 추가하거나 변경한 모든 것입니다. 각 항목은 고유한 `id`, `pages`에 있는 `pageId`, `type`을 가집니다. |
| `document` | `formValues`(필드 이름별), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark`, `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt`(비밀번호와 권한), `digitalSignature`(`cert` 에셋, 그 비밀번호, 필드, 선택 사항인 사유, 위치, 연락처). |

좌표는 회전하지 않은 페이지 공간에서 PDF 포인트 단위이며 원점은 왼쪽 위입니다. 색상은 `#rrggbb`입니다. `inspect` 응답에서 편집을 구성할 때 쓸 텍스트 범위, 상자, xref를 얻을 수 있습니다.

개체 `type` 값:

| `type` | 용도 |
|--------|---------|
| `textEdit` | 기존 텍스트 범위 하나를 교체합니다: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | 새 텍스트: `rect`, `text`, `font`, `size`, `color`, 그리고 정렬, 배경, 테두리, 회전, 불투명도. `mode`는 `content` 또는 `annotation`입니다. |
| `image` | 배치한 이미지: `rect`, `assetId`, 회전, 불투명도, 자르기. |
| `whiteout` | 채워진 사각형입니다. 내용을 제거하지 않고 가립니다. |
| `link` | `url`(`http`, `https`, `mailto`) 또는 `page` 대상이 있는 클릭 가능한 `rect`. |
| `markup` | `quads` 위의 `highlight`, `underline`, `strikeout`, `squiggly`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | 기본 주석: 스티커 메모, 자유 그리기 획, 도형(사각형, 타원, 선, 화살표, 폴리라인, 다각형, 구름), 스탬프, 측정. 주석은 댓글 텍스트, 답글, 검토 상태를 담는 선택 사항인 `meta`를 가질 수 있습니다. |
| `redaction` | `rects` 아래의 내용을 영구적으로 제거합니다. `fill`과 선택 사항인 `overlayText`를 가집니다. |
| `formField` | 새로 만들거나 교체하는 양식 필드: 텍스트, 체크박스, 라디오, 콤보, 목록, 서명, 버튼. |
| `annotPatch`, `annotDelete`, `widgetDelete` | `xref`로 기존 주석이나 위젯을 변경하거나 삭제합니다. |

글꼴은 `family`로 선택합니다. `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times`, `courier` 같은 카탈로그 id, CJK 또는 문자 체계별 글꼴 계열, 또는 범위의 내장 글꼴이 텍스트를 지원할 때 이를 재사용하는 `original`을 쓸 수 있습니다. 페이지, 개체, 편집 문서 크기, 추가 파일에는 제한이 적용됩니다. [구성](/ko/guide/configuration#processing-limits)의 `PDF_EDITOR_*` 변수를 참조하세요.

이 문서는 1페이지에 텍스트 상자를 추가하고, 한 줄을 강조하고, 사각형을 가리고, 양식 필드를 채웁니다.

```json
{
  "version": 1,
  "pages": [{ "id": "p1", "kind": "source", "source": "base", "index": 0, "rotate": 0 }],
  "objects": [
    {
      "id": "t1",
      "pageId": "p1",
      "type": "textBox",
      "rect": { "x0": 72, "y0": 72, "x1": 300, "y1": 100 },
      "text": "Reviewed",
      "font": { "family": "noto-sans" },
      "size": 14,
      "color": "#1f2937"
    },
    {
      "id": "h1",
      "pageId": "p1",
      "type": "markup",
      "subtype": "highlight",
      "quads": [[{ "x": 72, "y": 200 }, { "x": 300, "y": 200 }, { "x": 72, "y": 214 }, { "x": 300, "y": 214 }]],
      "color": "#ffd400",
      "opacity": 0.5
    },
    {
      "id": "r1",
      "pageId": "p1",
      "type": "redaction",
      "rects": [{ "x0": 72, "y0": 300, "x1": 240, "y1": 320 }]
    }
  ],
  "document": { "formValues": { "fullName": "Ada Lovelace" } },
  "export": { "scrubMetadata": true }
}
```

저장 결과에는 `warnings`가 포함될 수 있습니다. 각 항목은 `code`(예: `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), 해당하는 `objectId`, 메시지를 가진 객체입니다. 경고가 있어도 저장은 실패하지 않습니다. `replaceSkipped`는 서식이 다른 텍스트에 걸쳐 건너뛴 찾아 바꾸기 일치 수를 세고, `readOnlyFilled`는 읽기 전용이지만 그래도 채워진 필드의 이름을 나열합니다.

## 파일 라이브러리 {#file-library}

버전 이력이 있는 영구 파일 저장소.

| 메서드 | 경로 | 설명 |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | 워크스페이스에 파일 업로드(임시 처리) |
| `POST` | `/api/v1/files/upload` | 영구 파일 라이브러리에 파일 업로드 |
| `POST` | `/api/v1/files/save-result` | 도구 처리 결과를 새 파일 버전으로 저장 |
| `GET` | `/api/v1/files` | 저장된 파일 목록(페이지 처리, 검색 포함) |
| `GET` | `/api/v1/files/:id` | 파일 메타데이터 + 버전 체인 획득 |
| `GET` | `/api/v1/files/:id/download` | 파일 다운로드 |
| `GET` | `/api/v1/files/:id/thumbnail` | 300px JPEG 썸네일 획득 |
| `DELETE` | `/api/v1/files` | 파일 및 버전 체인 일괄 삭제(본문: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | 여러 파일을 ZIP 하나로 다운로드(본문: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | 삭제 후 한 시간 이내에 삭제한 파일과 버전 체인 복원(본문: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | URL 기반 가져오기를 위해 원격 URL을 워크스페이스로 페치 |
| `POST` | `/api/v1/preview` | 브라우저 호환 WebP 미리보기 생성(HEIC/HEIF/RAW 형식용) |
| `GET` | `/api/v1/files/:id/preview` | 저장된 PDF, 오피스 문서, 비디오 또는 오디오 파일에 대해 캐시되었거나 생성된 브라우저 호환 미리보기 스트리밍 |
| `POST` | `/api/v1/preview/generate` | 업로드된 미디어 파일을 먼저 저장하지 않고 온디맨드 MP4 또는 MP3 미리보기 생성 |
| `GET` | `/api/v1/download/:jobId/:filename` | 워크스페이스에서 처리된 파일 다운로드 |

도구 결과를 라이브러리에 자동 저장하려면 기존 라이브러리 파일을 참조하는 `fileId`을 멀티파트 폼 필드로 포함하세요. 처리된 결과가 새 버전으로 저장됩니다.

## 결과 공유 {#result-sharing}

완성된 도구 결과는 공개 링크를 통해 공유할 수 있습니다. 링크를 클릭하면 앱 셸이 없고 계정도 필요하지 않은 `/s/<token>` 페이지가 열립니다. URL의 토큰이 유일한 자격 증명입니다. 토큰은 43자 base64url 값으로, 생성 시 한 번 반환되고 SHA-256 다이제스트로 저장되므로 데이터베이스 읽기 시 링크를 재생할 수 없습니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | 인증 | 호출자가 소유한 완성된 출력 하나에 대한 링크를 만듭니다. 본문 `{jobId,filename,expiresIn,password?}`; `201`은 `{id,token,path,expiresAt,passwordProtected,clamped}`을 반환합니다. |
| `DELETE` | `/api/v1/result-shares/:id` | 인증 | 링크를 취소합니다. 취소된 링크는 즉시 확인을 중지합니다. |
| `GET` | `/api/v1/shares/:token` | 공개 | 링크가 잠금 해제될 때까지 메타데이터 또는 `{requiresPassword,expiresAt}`을 해결합니다. |
| `POST` | `/api/v1/shares/:token/unlock` | 공개 | 비밀번호를 확인하고 시간별 브라우저 부여를 설정하세요. |
| `GET` | `/api/v1/shares/:token/content` | 공개 | 미리보기를 위한 스트림 바이트입니다. 래스터 이미지 인라인, 기타 유형은 강제로 첨부됨 |
| `GET` | `/api/v1/shares/:token/download` | 공개 | 바이트를 첨부 파일로 스트리밍 |

`expiresIn`은(는) `1h`, `24h` 또는 `7d`입니다. 만료는 결과 보존 기한보다 오래 지속되지 않으며 `clamped: true`에서는 기한이 단축되었다고 말합니다. 선택적 비밀번호는 4~128자입니다. 5번의 잘못된 시도로 인해 링크가 15분 동안 잠기고 `429`에 `Retry-After`로 응답합니다. 올바른 비밀번호는 링크 만료로 제한되는 시간당 부여를 설정합니다.

Create는 작업, 출력 또는 남은 보존이 사라지면 `404`로 응답하고, 공유가 비활성화되면 `403`로 응답합니다. 이는 모든 방문자가 동일한 제한된 익명 사용자(#778)인 인스턴스와 누군가 로그인할 때까지(#132) 선택적 인증 인스턴스에서 발생합니다. 알 수 없음, 취소됨, 만료 및 제거 링크는 모두 `404`로 응답하며 토큰이 존재했음을 확인하는 다른 상태는 아닙니다. 비밀번호로 보호된 링크는 `unlock`가 성공할 때까지 콘텐츠 및 다운로드 경로에서 `401`로 응답합니다. `unlock`는 잘못된 비밀번호의 경우 `401`, 잘못된 본문의 경우 `400`, 데드 링크의 경우 `404`로 응답합니다. 취소는 누락된 링크 또는 외부 링크에 대해 `404`로 응답합니다.

메타데이터, 콘텐츠 및 다운로드 경로는 `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` 및 `X-Robots-Tag: noindex, nofollow`을 보냅니다. `/s/<token>` 페이지는 `robots` 및 `referrer` 메타 태그도 설정합니다. 경로당 속도 제한이 설정되지 않으므로 전역 제한기가 적용됩니다.


## API 키 관리 {#api-key-management}

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | 인증 | 새 키 생성 - 한 번만 표시됨 |
| `GET` | `/api/v1/api-keys` | 인증 | 키 목록(name, id, lastUsedAt - 원본 키 아님) |
| `DELETE` | `/api/v1/api-keys/:id` | 인증 | 키 삭제 |

## 팀 {#teams}

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | 관리자(`teams:manage`) | 팀 목록 |
| `POST` | `/api/v1/teams` | 관리자(`teams:manage`) | 팀 생성 |
| `PUT` | `/api/v1/teams/:id` | 관리자(`teams:manage`) | 팀 업데이트(최소 하나의 필드 필요) |
| `DELETE` | `/api/v1/teams/:id` | 관리자(`teams:manage`) | 팀 삭제(기본 팀 또는 멤버가 있는 팀은 삭제 불가) |

## 설정 {#settings}

런타임 구성은 인식된 키의 닫힌 집합을 사용합니다. 읽기에는 `settings:read`, 쓰기에는 `settings:write`가 필요하며, 보안 및 규정 준수 키에는 각각 `security:manage` 또는 `compliance:manage`도 필요합니다. 비밀 설정에는 전체 관리자 권한이 필요하고, 전용 엔드포인트가 관리하는 자격 증명과 상태는 여기서 읽기 전용입니다. 일괄 업데이트는 값을 쓰기 전에 검증됩니다.

| 메서드 | 경로 | 설명 |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | 모든 설정 획득 |
| `PUT` | `/api/v1/settings` | 설정 일괄 업데이트(키-값 쌍을 담은 JSON 본문) |
| `GET` | `/api/v1/settings/:key` | 키로 특정 설정 획득 |

대표 키: `disabledTools`(도구 ID의 JSON 배열), `enableExperimentalTools`(불리언), `loginAttemptLimit`(보안 정책), `auditRetentionDays`(규정 준수 정책). 알 수 없는 키는 거부됩니다.

## 환경설정 {#preferences}

사용자별 환경설정은 인스턴스 설정과 별개입니다. 인증된 모든 사용자는 자신의 환경설정 맵을 읽고 업데이트할 수 있습니다.

| 메서드 | 경로 | 설명 |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | 현재 사용자의 환경설정을 `{ "preferences": { ... } }`로 획득 |
| `PUT` | `/api/v1/preferences` | 현재 사용자에 대해 하나 이상의 환경설정 키를 업서트 |

## 저장된 도구 사전 설정 {#saved-tool-presets}

사전 설정은 파일 라이브러리처럼 범위가 지정된 하나의 도구에 대한 하나의 명명된 설정 개체입니다. 사용자는 자신의 행을 보고 변경하며 `files:all`은 모든 소유자에게 도달합니다. 도구 페이지는 설정을 저장하고 이를 동일한 양식으로 다시 로드하므로 `settings`은 도구 요청이 허용하는 것과 동일한 JSON 개체입니다. 16KB로 제한됩니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | 인증 | 하나의 도구에 대한 사용자 사전 설정을 최신 항목부터 나열합니다. |
| `POST` | `/api/v1/tool-presets` | 인증 | `{toolId,name,settings}`을 저장하고 `201`를 사용하여 `{preset}`을 반환합니다. |
| `PATCH` | `/api/v1/tool-presets/:id` | 인증 | 사전 설정 이름 바꾸기, 해당 설정 바꾸기 또는 둘 다 |
| `DELETE` | `/api/v1/tool-presets/:id` | 인증 | 사전 설정을 삭제하고 `{ok:true}`을 반환합니다. |

이름은 사용자 및 도구별로 고유합니다. 중복 답변은 `CONFLICT`로 `409`입니다. 누락되었거나, 외부이거나, 이미 삭제된 사전 설정은 `404`에 `NOT_FOUND`로 응답하며 결코 `403`로 응답하지 않습니다. 유효성 검사에서는 알 수 없는 도구 ID, 공백 또는 80자 이상의 이름, `400` 및 `VALIDATION_ERROR`이 포함된 비객체 또는 16KB 이상의 설정 페이로드를 거부합니다. 이러한 경로는 전역 제한기를 사용하며 경로별 제한을 설정하지 않습니다.


## 역할 {#roles}

세분화된 권한을 가진 커스텀 역할 관리.

역할 생성과 변경에는 권한 포함 제약이 적용됩니다. 제안된 역할이나 현재 역할은 행위자보다 높은 계층이거나, 행위자의 유효 권한을 초과하거나, 행위자의 도구 범위를 넓힐 수 없습니다. API 키 범위도 이 검사에 반영됩니다. 커스텀 역할을 삭제하려면 구성원에게 적용되는 기본 제공 `user` 폴백 역할을 할당할 권한도 필요합니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | 관리자(`audit:read`) | 사용자 수와 함께 모든 역할 목록 |
| `POST` | `/api/v1/roles` | 관리자(`security:manage`) | 커스텀 역할 생성(`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | 관리자(`security:manage`) | 커스텀 역할 업데이트(기본 제공 역할은 수정 불가) |
| `DELETE` | `/api/v1/roles/:id` | 관리자(`security:manage`) | 커스텀 역할 삭제(기본 제공 역할은 삭제 불가; 영향을 받는 사용자는 `user` 역할로 되돌아감) |

사용 가능한 권한(17개): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## 감사 로그 {#audit-log}

보안 관련 작업을 검토하기 위한 관리자 전용 엔드포인트.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | 관리자(`audit:read`) | 선택적 필터가 있는 페이지 처리된 감사 로그 |

쿼리 매개변수:

| 매개변수 | 설명 |
|-----------|-------------|
| `page` | 페이지 번호(기본값: 1) |
| `limit` | 페이지당 항목 수(기본값: 50, 최대: 100) |
| `action` | 액션 유형으로 필터링(예: `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | 소스 IP 주소로 필터링 |
| `from` | 이 ISO 8601 날짜 이후의 항목 필터링 |
| `to` | 이 ISO 8601 날짜 이전의 항목 필터링 |

## 분석 {#analytics}

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | 공개 | 유효한 분석 구성 획득(PostHog 키, Sentry DSN, 샘플 레이트). 컴파일 타임 베이크 또는 인스턴스 `analyticsEnabled` 설정으로 인해 분석이 꺼져 있으면 키, DSN, 인스턴스 ID는 비어 있습니다. |
| `POST` | `/api/v1/feedback` | 인증 | 명시적 사용자 피드백을 구성된 PostHog 프로젝트에 `feedback_submitted`로 제출. 이 경로는 분석 게이트를 준수하고, 제출 속도를 제한하며, `contactOk`이 true가 아닌 한 연락처 필드를 제거하고, 파일 내용, 파일 이름, 업로드 경로 또는 원본 비공개 오류 텍스트를 절대 받지 않습니다. 분석이 비활성화되면 `{ "ok": true, "accepted": false }`를 반환합니다. |
| `PUT` | `/api/v1/settings` | 관리자(`settings:write`) | 인스턴스 전체 옵트아웃 설정. 모두에 대해 분석을 끄려면 JSON 본문 `{ "analyticsEnabled": "false" }`을, 다시 켜려면 `"true"`를 보냅니다. |

## 기능 / AI 번들 {#features-ai-bundles}

AI 기능 번들 관리(Docker 환경에서 AI 모델 패키지 설치/제거). 커스텀 자동화에서 도구를 활성화할 때는 도구 수준 설치 엔드포인트를 선호하세요: 일부 AI 도구는 둘 이상의 공유 번들이 필요하며, 이 엔드포인트는 이미 설치된 번들을 건너뛰고 누락된 번들만 큐에 넣습니다.

OCR 는 하드 종속성이 아닌 선택적 향상 기능입니다. `fast` Tesseract 계층은 팩 없이 작동합니다. `POST /api/v1/admin/features/ocr/install`는 `balanced` 및 `best`에 대해 서명된 RapidOCR 팩을 Linux amd64 또는 arm64 에 설치합니다. 정확한 OCR 런타임은 CPU 전용 및 NVIDIA 호스트에서 CPU 를 사용하며 최소 4 GiB 의 유효 메모리(구성된 컨테이너 cgroup 제한, 그렇지 않으면 호스트 메모리)가 필요합니다. SnapOtter 는 `requiredMemoryBytes`, `effectiveMemoryBytes` 및 `insufficient-memory` 호환성 이유를 보고하고 다운로드하기 전에 호환되지 않는 설치를 거부합니다. 이 메모리 요구 사항은 `fast`에는 적용되지 않습니다. 팩은 대상에 따라 약 208-234 MiB 를 다운로드하고 409-488 MiB 를 설치합니다. 서명된 인덱스는 설치 중에 적용된 정확한 크기를 바인딩합니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | 인증 | 모든 기능 번들과 설치 상태 목록 |
| `POST` | `/api/v1/admin/features/:bundleId/install` | 관리자(`features:manage`) | 기능 번들 설치(비동기, 진행률 추적을 위해 `jobId` 반환) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | 관리자(`features:manage`) | 도구에 필요한 모든 번들 설치; 번들별 큐잉/건너뜀 상태 반환 |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | 관리자(`features:manage`) | 기능 번들 제거 및 모델 파일 정리 |
| `GET` | `/api/v1/admin/features/disk-usage` | 관리자(`features:manage`) | AI 모델의 총 디스크 사용량 획득 |
| `POST` | `/api/v1/admin/features/import` | 관리자(`features:manage`) | 레거시 AI 번들(`file`) 또는 서명된 오프라인 OCR 릴리스(`index` + `archive`) 가져오기 |

에어 갭 OCR 가져오기에는 릴리스의 서명이 포함되어야 합니다. `ocr-runtime-index.json` 그리고 일치하는 플랫폼 아카이브. SnapOtter 동일하게 적용됩니다 Ed25519 서명, 아티팩트 해시, 호환성, 추출, 온라인 설치에 사용되는 연기 테스트 검사:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

사용 `linux-arm64-cpu-py312` 에 보관 arm64. 다른 대상에 대해 서명된 아티팩트는 설치되지 않고 거부됩니다.

## 관리 작업 {#admin-operations}

관찰 가능성, 지원, 사용량 보고, 백업 상태를 위한 운영 엔드포인트.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | 관리자(`settings:write`) | 현재 런타임 로그 레벨 읽기 |
| `POST` | `/api/v1/admin/log-level` | 관리자(`settings:write`) | 런타임 로그 레벨 변경(`fatal`, `error`, `warn`, `info`, `debug`, `trace` 또는 `silent`) |
| `GET` | `/api/v1/metrics` | 관리자(`system:health`) | 텍스트 형식의 Prometheus 메트릭 |
| `GET` | `/api/v1/admin/support-bundle` | 관리자(`system:health`) | 편집된 진단 지원 번들 ZIP 다운로드 |
| `GET` | `/api/v1/admin/usage` | 관리자(`audit:read`) | 선택적 `days` 쿼리 매개변수가 있는 사용량 대시보드 데이터 |
| `GET` | `/api/v1/admin/backup-status` | 관리자(`system:health`) | 마지막 백업 메타데이터와 최신성 상태 읽기 |
| `POST` | `/api/v1/admin/backup-status` | 관리자(`system:health`) | 완료된 백업 기록(`type`, 선택적 `sizeBytes`, 선택적 `notes`) |

## 엔터프라이즈 API {#enterprise-apis}

이 경로들은 관련 엔터프라이즈 기능에 의해 라이선스 게이트가 적용됩니다. 여전히 나열된 SnapOtter 권한이 필요합니다.

**전체 권한의 기본 제공 관리자**는 인증된 주체가 `admin` 역할과 전체 유효 관리자 권한 집합을 보유함을 의미합니다. 관리자 권한이 하나라도 누락된 API 키 범위는 자격이 없습니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | 관리자(`audit:read`) | 필터와 함께 감사 항목을 JSON 또는 CSV로 내보내기 |
| `GET` | `/api/v1/enterprise/config/export` | 전체 권한의 기본 제공 관리자 | 편집된 인스턴스 구성, 커스텀 역할, 팀 내보내기 |
| `POST` | `/api/v1/enterprise/config/import` | 전체 권한의 기본 제공 관리자 | 선택적 드라이런과 함께 구성 가져오기 |
| `GET` | `/api/v1/enterprise/ip-allowlist` | 관리자(`security:manage`) | 구성된 CIDR 허용 목록 읽기 |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | 관리자(`security:manage`) | 자기 잠금 방지와 함께 CIDR 허용 목록 업데이트 |
| `GET` | `/api/v1/enterprise/legal-hold` | 관리자(`compliance:manage`) | 사용자 및 팀 법적 보존 목록 |
| `PUT` | `/api/v1/enterprise/legal-hold` | 관리자(`compliance:manage`) | 사용자 또는 팀에 법적 보존 적용 또는 해제 |
| `POST` | `/api/v1/enterprise/scim/token` | 전체 권한의 기본 제공 관리자 | SCIM 베어러 토큰 생성, 한 번만 반환됨 |
| `DELETE` | `/api/v1/enterprise/scim/token` | 전체 권한의 기본 제공 관리자 | 현재 SCIM 베어러 토큰 취소 |
| `GET` | `/api/v1/enterprise/siem/config` | 관리자(`webhooks:manage`) | SIEM 포워딩 구성 읽기 |
| `PUT` | `/api/v1/enterprise/siem/config` | 관리자(`webhooks:manage`) | SIEM 포워딩 구성 업데이트 |
| `GET` | `/api/v1/enterprise/webhooks` | 관리자(`webhooks:manage`) | 웹훅 대상 목록 |
| `POST` | `/api/v1/enterprise/webhooks` | 관리자(`webhooks:manage`) | 웹훅 대상 생성 |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | 관리자(`webhooks:manage`) | 웹훅 대상 업데이트 |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | 관리자(`webhooks:manage`) | 웹훅 대상 삭제 |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | 관리자(`webhooks:manage`) | 테스트 웹훅 페이로드 전송 |
| `POST` | `/api/v1/enterprise/users/:id/export` | 관리자(`compliance:manage`) | GDPR 사용자 내보내기 작업 시작 |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | 관리자(`compliance:manage`) | GDPR 내보내기 상태 및 다운로드 URL 읽기 |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | 관리자(`compliance:manage`; 대상 권한) | 확인 후 사용자 데이터 영구 삭제 |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | 관리자(`compliance:manage`; 전체 구성원 권한) | 확인 후 팀 데이터 영구 삭제 |
| `GET` | `/api/v1/admin/version` | 관리자(`system:health`) | 앱, 빌드, Node, 스키마 버전 메타데이터 읽기 |
| `GET` | `/api/v1/admin/migrations/pending` | 관리자(`system:health`) | 패키징된 마이그레이션과 적용된 마이그레이션 비교 |
| `GET` | `/api/v1/admin/upgrade-check` | 관리자(`system:health`) | 업그레이드 준비 상태 검사 실행 |

### SCIM 2.0 {#scim-2-0}

SCIM 디스커버리 엔드포인트는 공개입니다. 사용자 및 그룹 엔드포인트는 위에서 생성한 SCIM 베어러 토큰이 필요합니다. 버전이 없는 레거시 토큰은 유효하지 않으며 전체 권한의 기본 제공 관리자가 `so_scim_v2_...` 토큰으로 재발급해야 합니다.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | 공개 | SCIM 서버 기능 |
| `GET` | `/api/v1/scim/v2/Schemas` | 공개 | SCIM 스키마 디스커버리 |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | 공개 | SCIM 리소스 유형 디스커버리 |
| `GET` | `/api/v1/scim/v2/Users` | SCIM 토큰 | 선택적 SCIM 필터가 있는 사용자 목록 |
| `POST` | `/api/v1/scim/v2/Users` | SCIM 토큰 | 사용자 생성 |
| `GET` | `/api/v1/scim/v2/Users/:id` | SCIM 토큰 | 사용자 획득 |
| `PUT` | `/api/v1/scim/v2/Users/:id` | SCIM 토큰 | 사용자 교체 |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | SCIM 토큰 | 사용자 소프트 비활성화 |
| `GET` | `/api/v1/scim/v2/Groups` | SCIM 토큰 | 팀을 SCIM 그룹으로 목록화 |
| `POST` | `/api/v1/scim/v2/Groups` | SCIM 토큰 | 팀 생성 |
| `GET` | `/api/v1/scim/v2/Groups/:id` | SCIM 토큰 | 팀 획득 |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | SCIM 토큰 | 팀 및 그룹 멤버십 교체 |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | SCIM 토큰 | 팀 삭제 |

## 밈 템플릿 {#meme-templates}

밈 생성기 도구를 위한 지원 API.

| 메서드 | 경로 | 접근 권한 | 설명 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | 인증 | 텍스트 상자 위치와 함께 사용 가능한 모든 밈 템플릿 목록 |
| `GET` | `/api/v1/meme-templates/full/:filename` | 인증 | 전체 크기 템플릿 이미지 제공 |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | 인증 | 템플릿 썸네일 제공 |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | 인증 | 밈 텍스트 렌더링에 사용되는 폰트 파일 제공 |

## 오류 응답 {#error-responses}

모든 오류는 JSON을 반환합니다:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| 상태 | 의미 |
|--------|---------|
| 400 | 잘못된 요청 / 검증 실패 |
| 401 | 인증되지 않음 |
| 403 | 권한 부족 |
| 404 | 리소스를 찾을 수 없음 |
| 413 | 파일이 너무 큼(`MAX_UPLOAD_SIZE_MB` 참고) |
| 422 | 검증 후 처리 실패 |
| 429 | 속도 제한(`RATE_LIMIT_PER_MIN` 참고) |
| 409 | 필수 AI 기능 번들이 설치되지 않음(`FEATURE_NOT_INSTALLED`) |
| 500 | 내부 서버 오류 |
| 503 | 서버가 업로드나 결과를 저장할 수 없거나 필요한 엔진을 실행할 수 없습니다. `code`이 어느 경우인지 알려 줍니다. 저장소 오류는 `workspace-cap`(업로드가 남은 작업 공간 저장소에 들어가지 않음), `disk-free-floor`(디스크 여유 공간이 하한 미만), `storage-full`, `storage-not-writable`, `storage-write-failed`, `storage-unavailable`(로컬 파일 시스템이나 S3 서비스에 연결할 수 없음) 중 하나입니다. `ENGINE_UNAVAILABLE`은 디코더, ffprobe 또는 qpdf가 실행되지 못했음을 뜻합니다. 잠시 후 다시 시도하세요. 저장소 오류는 공간이 확보되거나 저장소 서비스가 복구되면 사라지고, `ENGINE_UNAVAILABLE`는 관리자가 엔진을 수리하거나 다시 설치하면 사라집니다. |
