---
description: "SnapOtter 的 monorepo 结构、应用与包架构、请求生命周期以及资源占用。"
i18n_source_hash: dbd292a9ff03
i18n_provenance: machine
i18n_output_hash: fe82823ff9e6
i18n_hash_version: 2
---

# 架构 {#architecture}

SnapOtter 是一个使用 pnpm workspaces 和 Turborepo 管理的 monorepo。它以一个 3 容器的 Docker Compose 栈部署：SnapOtter 应用镜像、PostgreSQL 17 和 Redis 8。

## 项目结构 {#project-structure}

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

## 包 {#packages}

### `@snapotter/image-engine` {#snapotter-image-engine}

基于 [Sharp](https://sharp.pixelplumbing.com/) 构建的核心图像处理库。它处理所有非 AI 操作：缩放、裁剪、旋转、翻转、转换、压缩、剥离元数据以及颜色调整（亮度、对比度、饱和度、灰度、棕褐色、反相、颜色通道）。

此包没有网络依赖，完全在进程内运行。

### `@snapotter/ai` {#snapotter-ai}

调用本机和 Python ML 运行时的桥接层。 大多数 Python 工具使用持久性 dispatcher 来预导入重型库（PIL、NumPy、MediaPipe、rembg），因此后续调用会跳过导入开销。 OCR 与可变共享环境隔离：`fast` 调用本机 Tesseract，而 `balanced` 和 `best` 使用固定到活动不可变 RapidOCR/ONNX 生成的专用持久 JSONL dispatcher。 每个请求都包含一个 generation lease。 激活首先在候选者上运行 smoke test，然后自动切换到其 dispatcher。 先前的 dispatcher 在其生成被垃圾收集之前耗尽。

**模型不会被预加载。** 每个工具脚本在请求时从磁盘加载其模型权重，并在请求结束时释放。完整的内存概况见[资源占用](#resource-footprint)。

支持的操作：背景去除 (rembg/BiRefNet)、放大 (RealESRGAN)、人脸模糊 (MediaPipe)、人脸增强 (GFPGAN/CodeFormer)、对象擦除 (LaMa ONNX)、OCR（带有 PP-OCR ONNX 型号的 Tesseract 和 RapidOCR）、着色 (DDColor)、噪声消除、红眼消除、照片修复、护照照片生成、透明度修复（BiRefNet HR-matting）和内容感知调整大小（Go caire 二进制）。

Python 脚本位于 `packages/ai/python/` 中。大型可选模型包根据需要安装到持久 `/data/ai` 卷中。准确的 OCR 使用签名的、特定于平台的工件；内置 Tesseract 层无需下载模型包。

### `@snapotter/shared` {#snapotter-shared}

前端和后端共用的共享 TypeScript 类型、常量（如 `APP_VERSION` 和工具定义）以及 i18n 翻译字符串。

## 应用 {#applications}

### API（`apps/api`） {#api-apps-api}

一个 Fastify v5 服务器，暴露跨五种模态（image、video、audio、PDF、file）的 200+ 个工具路由，负责处理：
- 文件上传、临时工作区管理以及持久化文件存储
- 用户文件库（`user_files` 表）：默认情况下，保存的编辑会存储为一个独立的新文件；而当你覆盖原文件时，则存储为一个与父文件链接的版本。它记录所应用的工具（`toolChain`），并为 Files 页面自动生成缩略图
- 工具执行（将每个工具请求路由到图像引擎或 AI 桥接层）
- 流水线编排（顺序串联多个工具）
- 通过 BullMQ 作业队列进行带并发控制的批处理（池：image、media、ai、docs、system）
- 用户认证、RBAC（带完整权限集的 admin/user 角色）、API 密钥管理和限流
- 团队管理，仅限管理员的 CRUD；用户通过其个人资料上的 `team` 字段被分配到某个团队
- 运行时设置，`settings` 表中的键值存储，无需重新部署即可控制 `disabledTools`、`enableExperimentalTools`、`loginAttemptLimit` 及其他运维开关
- 通过数据库支持的设置实现自定义品牌化和运行时偏好
- 位于 `/api/docs` 的 Scalar/OpenAPI 文档
- 在生产环境中将构建后的前端作为 SPA 提供服务

关键依赖：Fastify、Drizzle ORM（pg-core、node-postgres）、Sharp、BullMQ、ioredis、用于校验的 Zod。

服务器在收到 SIGTERM/SIGINT 时会优雅关闭：排空 HTTP 连接、停止 BullMQ workers、关闭 Python dispatcher，并关闭数据库连接。

### Web（`apps/web`） {#web-apps-web}

一个使用 Vite 构建的 React 19 单页应用。使用 Zustand 进行状态管理，使用 Tailwind CSS v4 进行样式设计，使用 Lucide 提供图标。通过 REST 和 SSE（用于进度追踪）与 API 通信。

页面包括工具工作区、用于管理持久化上传和结果的 Files 页面、自动化/流水线构建器，以及管理员设置面板。

在生产环境中，构建后的前端由 Fastify 后端提供服务，因此 Docker 容器中没有单独的 web 服务器。

### 文档（`apps/docs`） {#docs-apps-docs}

即本 VitePress 站点。在推送到 `main` 时自动部署到 Cloudflare Pages。

## 一个请求如何流转 {#how-a-request-flows}

1. 用户在 web UI 中选择一个工具并上传一个文件。
2. 前端向 `/api/v1/tools/:section/:toolId` 发送一个包含文件和设置的 multipart POST。
3. API 路由使用 Zod 校验输入，然后分派处理。
4. 对于标准工具，作业会被入队到相应的 BullMQ 池（根据模态选择 image、media 或 docs）。进程内的 BullMQ worker 会根据 EXIF 元数据自动定向图像、运行该工具的处理函数并返回结果。
5. 对于大多数 AI 工具，TypeScript 桥会向持久 Python dispatcher 发送请求。 快速 OCR 而是调用 Tesseract，而准确的 OCR 从活动的不可变 OCR 生成中启动固定的可执行文件。 请求的 OCR 层在入口处固定，并且在执行期间永远不会默默更改。
6. 作业进度会被持久化到 PostgreSQL 中的 `jobs` 表，因此状态可在容器重启后保留。实时更新通过 `/api/v1/jobs/:jobId/progress` 处的 SSE 传递。
7. API 返回一个 `jobId` 和 `downloadUrl`。用户从 `/api/v1/download/:jobId/:filename` 下载处理后的文件。

对于流水线，API 将每一步的输出作为下一步的输入，按顺序运行它们。

对于批处理，API 使用带每步子作业的 BullMQ flows，并返回一个包含所有处理后文件的 ZIP 文件。

## 资源占用 {#resource-footprint}

SnapOtter 的设计目标是低空闲内存占用。启动时不会预加载或保持任何内容处于热态。

### 空闲时 {#at-idle}

Node.js/Fastify 进程、PostgreSQL 和 Redis 均在运行。三个容器（Node.js 进程、Postgres 和 Redis）合计的典型空闲 RAM 约为 **~200-300 MB**。没有 Python 进程，内存中也没有模型权重。

### 什么会启动，以及何时启动 {#what-starts-and-when}

| 组件 | 何时启动 | 活动时的内存 |
|-----------|-------------|---------------------|
| Fastify 服务器 + Postgres + Redis | 容器启动 | 合计约 200-300 MB |
| BullMQ workers | 容器启动（进程内） | 每个池一个 worker（image、media、ai、docs、system） |
| Python dispatcher | 首个 AI 工具请求 | Python 解释器 + 预导入的库（PIL、NumPy、MediaPipe、rembg），预热后约 1.3 GB，无模型权重。在没有请求的情况下，经过 [`AI_SIDECAR_IDLE_TIMEOUT`](/zh-CN/guide/configuration#env-ai-sidecar-idle-timeout)（600 秒）后退出 |
| 精准 OCR 运行时 | 首个 `balanced` 或 `best` OCR 请求 | 预热后约 0.7 GB。同样在空闲后退出 |
| AI 模型权重 | 特定工具的请求期间 | 从磁盘加载。在 GPU 主机上，它们可以在请求之间保持缓存（见下文） |

### 模型加载 {#model-loading}

模型权重文件位于磁盘上的 `/data/ai/models`（`MODELS_PATH`）。每个 AI 工具脚本仅将其自身的模型加载到内存中。

在 GPU 主机上，已加载的模型会保留在会话缓存中，因此连续运行同一个工具时会跳过重新加载。缓存默认最多占用 40% 的 GPU 内存（[`AI_SESSION_CACHE_BYTES`](/zh-CN/guide/configuration#env-ai-session-cache-bytes)），模型闲置 [`AI_SESSION_IDLE_TIMEOUT`](/zh-CN/guide/configuration#env-ai-session-idle-timeout)（600 秒）后会被丢弃。在仅有 CPU 的主机上默认没有缓存，因此每个 AI 请求都会加载其模型并在之后释放。当 dispatcher 因空闲而退出时，所有缓存的模型也随之释放。

### 首个 AI 请求的冷启动 {#first-ai-request-cold-start}

容器启动时 Python dispatcher 并未运行。首个 AI 请求会启动它并等待其就绪，库的导入需要几秒钟。之后的请求会复用正在运行的 dispatcher，直到它空闲达到 `AI_SIDECAR_IDLE_TIMEOUT`；将其设为 `0` 可让它保持运行。文档工具的 Python 进程遵循相同的生命周期。
