---
description: "SnapOtter의 모노레포 구조, 앱 및 패키지 아키텍처, 요청 라이프사이클, 리소스 사용량."
i18n_source_hash: dbd292a9ff03
i18n_provenance: machine
i18n_output_hash: bd9c6a3c57cc
i18n_hash_version: 2
---

# 아키텍처 {#architecture}

SnapOtter는 pnpm 워크스페이스와 Turborepo로 관리되는 모노레포입니다. SnapOtter 앱 이미지, PostgreSQL 17, Redis 8의 3개 컨테이너 Docker Compose 스택으로 배포됩니다.

## 프로젝트 구조 {#project-structure}

```
snapotter/
├── apps/
│   ├── api/          # Fastify backend
│   ├── web/          # React + Vite frontend
│   └── docs/         # This VitePress site
├── packages/
│   ├── image-engine/ # Sharp-based image operations
│   ├── media-engine/ # FFmpeg spawn + progress parsing
│   ├── doc-engine/   # qpdf, LibreOffice, ghostscript wrappers
│   ├── ai/           # Python AI model bridge
│   └── shared/       # Types, constants, i18n
└── docker/           # Dockerfile and Compose config
```

## 패키지 {#packages}

### `@snapotter/image-engine` {#snapotter-image-engine}

[Sharp](https://sharp.pixelplumbing.com/) 위에 구축된 핵심 이미지 처리 라이브러리입니다. 크기 조정, 크롭, 회전, 뒤집기, 변환, 압축, 메타데이터 제거, 색상 조정(밝기, 대비, 채도, 그레이스케일, 세피아, 반전, 색상 채널) 등 AI가 아닌 모든 작업을 처리합니다.

이 패키지는 네트워크 의존성이 없으며 완전히 인프로세스로 실행됩니다.

### `@snapotter/ai` {#snapotter-ai}

네이티브 및 Python ML 런타임을 호출하는 브리지 레이어입니다. 대부분의 Python 도구는 무거운 라이브러리(PIL, NumPy, MediaPipe, rembg)를 미리 가져오는 영구 dispatcher 를 사용하므로 후속 호출에서는 가져오기 오버헤드를 건너뜁니다. OCR 는 변경 가능한 공유 환경에서 격리됩니다. `fast`는 기본 Tesseract 를 호출하는 반면, `balanced` 및 `best`는 변경 불가능한 활성 RapidOCR/ONNX 세대에 고정된 전용 영구 JSONL dispatcher 를 사용합니다. 각 요청에는 generation lease 가 포함됩니다. 활성화는 먼저 후보에서 smoke test 를 실행한 다음 원자적으로 해당 dispatcher 로 전환합니다. 이전 dispatcher 는 해당 세대가 가비지 수집되기 전에 드레인됩니다.

**모델은 사전 로드되지 않습니다.** 각 도구 스크립트는 요청 시점에 디스크에서 모델 가중치를 로드하고 요청이 끝나면 이를 해제합니다. 전체 메모리 프로필은 [리소스 사용량](#resource-footprint)을 참고하세요.

지원되는 작업: 배경 제거(rembg/BiRefNet), 업스케일링(RealESRGAN), 얼굴 흐림(MediaPipe), 얼굴 향상(GFPGAN/CodeFormer), 개체 삭제(LaMa ONNX), OCR(Tesseract 및 RapidOCR(PP-OCR ONNX 모델 포함)), 색상화(DDColor), 노이즈 제거, 적목 현상 제거, 사진 복원, 여권 사진 생성, 투명도 수정(BiRefNet HR-매팅) 및 내용 인식 크기 조정(Go caire 바이너리).

Python 스크립트는 `packages/ai/python/`에 있습니다. 용량이 큰 옵션 모델 팩은 요청 시 영구 `/data/ai` 볼륨에 설치됩니다. 정확한 OCR은 서명된 플랫폼별 아티팩트를 사용하며, 내장된 Tesseract 계층에는 모델 팩 다운로드가 필요하지 않습니다.

### `@snapotter/shared` {#snapotter-shared}

프런트엔드와 백엔드 모두에서 사용하는 공유 TypeScript 타입, 상수(`APP_VERSION` 및 도구 정의 등), i18n 번역 문자열입니다.

## 애플리케이션 {#applications}

### API (`apps/api`) {#api-apps-api}

다섯 가지 모달리티(image, video, audio, PDF, file)에 걸친 200+개의 도구 경로를 노출하는 Fastify v5 서버로, 다음을 처리합니다.
- 파일 업로드, 임시 워크스페이스 관리, 영구 파일 저장
- 사용자 파일 라이브러리(`user_files` 테이블): 저장된 편집본은 기본적으로 독립적인 새 파일로 저장되며, 원본을 덮어쓸 때는 부모와 연결된 버전으로 저장됩니다. 어떤 도구가 적용되었는지(`toolChain`)를 기록하고 Files 페이지를 위한 썸네일이 자동 생성됩니다
- 도구 실행(각 도구 요청을 이미지 엔진 또는 AI 브리지로 라우팅)
- 파이프라인 오케스트레이션(여러 도구를 순차적으로 연결)
- BullMQ 작업 큐(풀: image, media, ai, docs, system)를 통한 동시성 제어가 있는 배치 처리
- 사용자 인증, RBAC(전체 권한 세트가 있는 admin/user 역할), API 키 관리, 속도 제한
- 팀 관리 - admin 전용 CRUD. 사용자는 프로필의 `team` 필드를 통해 팀에 할당됩니다
- 런타임 설정 - `settings` 테이블의 키-값 저장소로, 재배포 없이 `disabledTools`, `enableExperimentalTools`, `loginAttemptLimit` 및 기타 운영 노브를 제어합니다
- 데이터베이스 기반 설정을 통한 사용자 지정 브랜딩 및 런타임 환경설정
- `/api/docs`의 Scalar/OpenAPI 문서
- 프로덕션에서 빌드된 프런트엔드를 SPA로 서빙

주요 의존성: Fastify, Drizzle ORM(pg-core, node-postgres), Sharp, BullMQ, ioredis, 검증을 위한 Zod.

서버는 SIGTERM/SIGINT에서 정상 종료를 처리합니다. HTTP 연결을 드레인하고, BullMQ 워커를 중지하며, Python 디스패처를 종료하고, 데이터베이스 연결을 닫습니다.

### Web (`apps/web`) {#web-apps-web}

Vite로 빌드된 React 19 단일 페이지 앱입니다. 상태 관리에 Zustand, 스타일링에 Tailwind CSS v4, 아이콘에 Lucide를 사용합니다. REST와 SSE(진행률 추적용)를 통해 API와 통신합니다.

페이지에는 도구 워크스페이스, 영구 업로드 및 결과를 관리하는 Files 페이지, 자동화/파이프라인 빌더, 관리자 설정 패널이 포함됩니다.

빌드된 프런트엔드는 프로덕션에서 Fastify 백엔드가 서빙하므로 Docker 컨테이너에 별도의 웹 서버가 없습니다.

### Docs (`apps/docs`) {#docs-apps-docs}

이 VitePress 사이트입니다. `main`로 푸시하면 Cloudflare Pages에 자동으로 배포됩니다.

## 요청이 흐르는 방식 {#how-a-request-flows}

1. 사용자가 웹 UI에서 도구를 선택하고 파일을 업로드합니다.
2. 프런트엔드는 파일과 설정을 담아 `/api/v1/tools/:section/:toolId`에 멀티파트 POST를 보냅니다.
3. API 경로는 Zod로 입력을 검증한 다음 처리를 디스패치합니다.
4. 표준 도구의 경우 작업이 적절한 BullMQ 풀(모달리티에 따라 image, media 또는 docs)로 큐에 추가됩니다. 인프로세스 BullMQ 워커는 EXIF 메타데이터를 기반으로 이미지 방향을 자동 조정하고, 도구의 처리 함수를 실행한 다음 결과를 반환합니다.
5. 대부분의 AI 도구의 경우 TypeScript 브리지는 영구 Python dispatcher 에 요청을 보냅니다. 빠른 OCR 는 대신 Tesseract 를 호출하고 정확한 OCR 는 변경 불가능한 활성 OCR 생성에서 고정된 실행 파일을 시작합니다. 요청된 OCR 계층은 수신 시 고정되며 실행 중에 자동으로 변경되지 않습니다.
6. 작업 진행률은 PostgreSQL의 `jobs` 테이블에 유지되므로 상태가 컨테이너 재시작에도 살아남습니다. 실시간 업데이트는 `/api/v1/jobs/:jobId/progress`의 SSE를 통해 전달됩니다.
7. API는 `jobId`와 `downloadUrl`을 반환합니다. 사용자는 `/api/v1/download/:jobId/:filename`에서 처리된 파일을 다운로드합니다.

파이프라인의 경우 API는 각 단계의 출력을 다음 단계의 입력으로 공급하여 순차적으로 실행합니다.

배치 처리의 경우 API는 단계별 자식 작업이 있는 BullMQ 플로우를 사용하고 처리된 모든 파일이 담긴 ZIP 파일을 반환합니다.

## 리소스 사용량 {#resource-footprint}

SnapOtter는 낮은 유휴 메모리 사용량을 위해 설계되었습니다. 시작 시 사전 로드되거나 워밍업 상태로 유지되는 것은 없습니다.

### 유휴 상태 {#at-idle}

Node.js/Fastify 프로세스, PostgreSQL, Redis가 실행됩니다. 일반적인 유휴 RAM은 세 컨테이너(Node.js 프로세스, Postgres, Redis) 전체에서 **약 200-300 MB**입니다. Python 프로세스도, 메모리 내 모델 가중치도 없습니다.

### 무엇이 언제 시작되는가 {#what-starts-and-when}

| 구성 요소 | 시작 시점 | 활성 중 메모리 |
|-----------|-------------|---------------------|
| Fastify 서버 + Postgres + Redis | 컨테이너 시작 | 총 약 200-300 MB |
| BullMQ 워커 | 컨테이너 시작(인프로세스) | 풀당 하나의 워커(image, media, ai, docs, system) |
| Python 디스패처 | 첫 AI 도구 요청 | Python 인터프리터 + 사전 임포트된 라이브러리(PIL, NumPy, MediaPipe, rembg), 워밍업 후 약 1.3 GB. 요청이 없으면 [`AI_SIDECAR_IDLE_TIMEOUT`](/ko/guide/configuration#env-ai-sidecar-idle-timeout)(600초) 후 종료됩니다 |
| 정확도 우선 OCR 런타임 | 첫 `balanced` 또는 `best` OCR 요청 | 워밍업 후 약 0.7 GB. 유휴 시 종료되는 방식은 같습니다 |
| AI 모델 가중치 | 특정 도구의 요청 중 | 디스크에서 로드됩니다. GPU 호스트에서는 요청 사이에 캐시에 남을 수 있습니다(아래 참고) |

### 모델 로딩 {#model-loading}

모델 가중치 파일은 디스크의 `/data/ai/models`(`MODELS_PATH`) 아래에 있습니다. 각 AI 도구 스크립트는 자신의 모델만 메모리에 로드합니다.

GPU 호스트에서는 로드된 모델이 세션 캐시에 남아 같은 도구를 연속으로 실행할 때 다시 로드하지 않습니다. 캐시는 기본적으로 GPU 메모리의 최대 40%를 차지하며([`AI_SESSION_CACHE_BYTES`](/ko/guide/configuration#env-ai-session-cache-bytes)), 모델이 [`AI_SESSION_IDLE_TIMEOUT`](/ko/guide/configuration#env-ai-session-idle-timeout)(600초) 동안 사용되지 않으면 제거합니다. CPU 전용 호스트에는 기본적으로 캐시가 없으므로 각 AI 요청이 모델을 로드하고 끝나면 해제합니다. 디스패처가 유휴 상태로 종료되면 캐시된 모델도 모두 함께 사라집니다.

### 첫 AI 요청 콜드 스타트 {#first-ai-request-cold-start}

컨테이너가 시작될 때 Python 디스패처는 실행되지 않습니다. 첫 AI 요청이 디스패처를 시작하고 준비될 때까지 기다리며, 라이브러리를 임포트하는 데 몇 초가 걸립니다. 이후 요청은 `AI_SIDECAR_IDLE_TIMEOUT` 동안 유휴 상태가 될 때까지 실행 중인 디스패처를 재사용합니다. 계속 실행해 두려면 `0`으로 설정하세요. 문서 도구용 Python 프로세스도 같은 수명 주기를 따릅니다.
