---
description: "AI 引擎参考，涵盖所有本地 ML 工具。抠图、放大、OCR、人脸检测、照片修复等。"
i18n_source_hash: f061640f805e
i18n_provenance: machine
i18n_output_hash: f36ea63c7e3e
i18n_hash_version: 2
---

# AI 引擎参考 {#ai-engine-reference}

`@snapotter/ai` 包协调本机工具和 Python 运行时以进行本地 ML 操作。大多数 ML 工具使用持久的 Python sidecar 来实现快速热启动。OCR 是故意分开的：`fast` 调用本机 Tesseract 二进制文件，而 `balanced` 和 `best` 使用专用的持久性 JSONL dispatcher，固定到 `/data/ai/v3` 下的活动不可变 RapidOCR 代。每个请求都包含一个 generation lease。在升级期间，SnapOtter 在激活之前在候选者上运行 smoke test，自动切换到新的 dispatcher，然后在 garbage collection 之前耗尽旧代。

NVIDIA CUDA 由支持它的运行时自动检测和使用。OCR 在每个主机上使用 CPU，包括具有 NVIDIA GPU 的系统，避免 CUDA 和该工具的驱动程序耦合。

目前不支持通过 VA-API、Quick Sync 或 OpenCL 使用 Intel/AMD 集成显卡加速 AI 推理。将 `/dev/dri` 映射到容器中并不会加速这些 Python 边车工具，除非有支持 CUDA 的 NVIDIA GPU 可用。

21 个 Python 边车 AI 工具，覆盖四种模态（图像、音频、视频、文档），另有 2 个具备可选 AI 能力的工具。所有模型均在本地运行，首次下载模型后无需联网。

## 架构 {#architecture}

```
Node.js Tool Route
      |
      v
 @snapotter/ai bridge.ts
      | (stdin/stdout JSON + stderr progress events)
      v
 +-- Native Tesseract + Ghostscript (fast image/PDF OCR)
 |
 +-- Isolated OCR runtime (persistent JSONL dispatcher)
 |     `-- RapidOCR + ONNX Runtime CPU + pinned PP-OCR models
 |
 `-- Python dispatcher (persistent process, "ai" profile)
      |
      |-- remove_bg.py        (rembg / BiRefNet)
      |-- upscale.py          (RealESRGAN)
      |-- inpaint.py          (LaMa ONNX)
      |-- outpaint.py         (LaMa canvas expansion)
      |-- detect_faces.py     (MediaPipe)
      |-- face_landmarks.py   (MediaPipe landmarks)
      |-- enhance_faces.py    (GFPGAN / CodeFormer)
      |-- colorize.py         (DDColor)
      |-- alt_text.py         (BLIP image captioning)
      |-- noise_removal.py    (SCUNet / tiered denoising)
      |-- red_eye_removal.py  (landmark + color analysis)
      |-- restore.py          (scratch repair + enhancement + denoising)
      |-- transcribe.py       (faster-whisper speech-to-text)
      |-- stem_separation.py  (Demucs music stem separation)
      +-- install_feature.py  (on-demand bundle installer)
```

一个独立的 "docs" 调度器配置用文档处理脚本（`doc_pagecount`、`doc_health`、`doc_flatten`、`doc_redact`、`doc_text`、`doc_to_word`、`doc_metadata`、`doc_html_pdf`）替换了 AI 白名单，并跳过繁重的 ML 导入。

**超时：** 默认 300 秒；OCR 和 BiRefNet 抠图为 600 秒。

## 功能包 {#feature-bundles}

AI 模型按共享依赖栈打包，而不是每个工具一个归档。当多个工具使用同一模型系列、Python wheel 或原生库时，一个功能包可以启用多个工具。这样可以让发布用的 Docker 镜像更小，并避免重复存储相同的抠图、人脸检测、OCR、修复和语音模型副本。

Docker 镜像随附应用程序以及通用运行时。大型模型归档会按需下载到常驻的 `/data/ai` 卷中，然后供每个需要它的工具复用。如果某个包因为另一个工具需要而已经安装，那么启用一个新的依赖工具时不会再次下载该包。

大多数 AI 工具都需要一个或多个功能包才能运行。管理 UI 通过 `POST /api/v1/admin/tools/:toolId/features/install` 按工具安装这些包，它会解析完整的功能包列表，跳过已安装的功能包，并仅将缺少的下载加入队列。例如，在全新实例上启用 Passport Photo 会将 `background-removal` 和 `face-detection` 加入队列；在已安装 Background Removal 之后启用它，则只会将 `face-detection` 加入队列。OCR 是例外，因为 `fast` 不需要包；请通过 UI 或 `POST /api/v1/admin/features/ocr/install` 安装其可选的精确运行时。

| 功能包 | 大小 | CPU 内存下限 | 共享依赖组 | 使用它的工具 |
|--------|------|------------------|-------------------------|-------------------|
| `background-removal` | 4-5 GB | 4 GB RAM（约 2.5 GB 可用） | rembg / BiRefNet 抠图 | remove-background、passport-photo、transparency-fixer、background-replace、blur-background |
| `face-detection` | 30-60 MB | 2 GB RAM（约 0.5 GB 可用） | MediaPipe 人脸检测与关键点 | blur-faces、red-eye-removal、smart-crop |
| `object-eraser-colorize` | 1-2 GB | 4 GB RAM（约 2 GB 可用） | LaMa 图像修复/外扩与 DDColor | erase-object、colorize、ai-canvas-expand |
| `inpaint-hq` | 5-7 GB | 8 GB RAM（约 6 GB 可用） | Stable Diffusion 1.5 高质量图像修复 | erase-object（`qualityMode: "hq"`） |
| `upscale-enhance` | 5-6 GB | 4 GB RAM（约 2.5 GB 可用） | RealESRGAN、GFPGAN / CodeFormer、降噪 | upscale、enhance-faces、noise-removal |
| `blip-image-captioning` | 2-3 GB | 4 GB RAM（约 3 GB 可用） | Salesforce BLIP image captioning | alt-text |
| `photo-restoration` | 4-5 GB | 4 GB RAM（约 3 GB 可用） | 划痕修复与修复流水线 | restore-photo |
| `ocr` | ~208-234 MiB 下载 / ~409-488 MiB 安装 | 4 GiB 配置的有效内存（`fast` 可在 2 GB 上运行） | 可选 RapidOCR 3.9.1、ONNX Runtime 1.20.1 和固定 PP-OCR 模型 | ocr、ocr-pdf（仅限 `balanced` 和 `best`） |
| `transcription` | 800-900 MB | 4 GB RAM（约 2 GB 可用） | faster-whisper 语音转文本模型 | transcribe-audio、auto-subtitles |
| `stem-separation` | 2-3 GB | 4 GB RAM（约 3 GB 可用） | Demucs htdemucs and htdemucs_ft music stem separation | stem-separation |

具有跨包依赖的工具：

| 工具 | 所需功能包 | 原因 |
|------|------------------|-----|
| `passport-photo` | `background-removal`、`face-detection` | 先移除背景，然后使用人脸关键点将裁剪对齐到护照和证件照规则。 |
| `enhance-faces` | `upscale-enhance`、`face-detection` | 在对选定的人脸区域运行 GFPGAN 或 CodeFormer 增强之前先检测人脸。 |

仅当安装了工具所需的所有功能包后，该工具才可用。有两个功能包是可选的而非必需的：OCR 的内置 `fast` 层在没有 OCR 包的情况下仍然可用，而 `erase-object` 无论是否安装了 `object-eraser-colorize`，都在 `inpaint-hq` 中的 LaMa 模型上运行；可选的 `inpaint-hq` 包只会将其升级为基于 diffusion 的高质量模式。部分安装是有效的，并且是增量处理的：已安装的功能包会被复用，缺少的功能包显示为下载，排队的安装一次运行一个，因此共享的 Python 环境不会被同时修改。

### 通过镜像下载 {#downloading-through-a-mirror}

功能包归档和精确 OCR 运行时都从 huggingface.co 下载。如果该主机被屏蔽或速度很慢，请在应用容器上将 `HF_ENDPOINT` 设置为 Hugging Face 镜像，例如 `HF_ENDPOINT=https://hf-mirror.com`。每个功能包的下载和 OCR 运行时都会使用它，包括回退下载器和安装错误中的手动下载链接。请使用不带凭据的 `https` URL；OCR 运行时安装会拒绝其他任何值。完整性不依赖镜像：每个功能包归档都会按其 SHA-256 校验，OCR 运行时索引已签名，因此提供被篡改文件的镜像会导致安装失败。例外是 `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`：补全缺失模型权重的运行时下载同样使用 `HF_ENDPOINT`，而这些权重不做校验和验证，所以只应将两者与你信任的镜像搭配使用。如果服务器是通过代理访问互联网，请参见[出站代理与私有 CA](/zh-CN/guide/deployment#outbound-proxy-and-private-ca)。

### 一次性安装所有功能包 {#installing-every-bundle-at-once}

设置中的 AI 功能页面有一个 **Install All** 按钮，会排队安装主机能够运行的所有功能包。它会跳过已经安装的内容，跳过被报告为与主机不兼容的功能包，并对失败的功能包重试一次后再继续。对于普通实例，这个按钮就是全部答案，下面的内容都不需要。

先规划好磁盘空间。所有功能包安装后合计约 24-30 GB，它们会存放在数据卷的 `/data/ai` 中，而不是镜像里，因此能在 `docker compose down` 和重新创建容器后保留下来。每台主机只需安装一次，而不是每次升级都安装。

在无人值守、没有人会去点击按钮的预配场景中，可以使用管理员 API 密钥将每个功能包 POST 到安装端点。服务器会将它们排队，因此可以一次性发送全部十个，无需等待：

```bash
KEY=si_your_admin_key
for b in background-removal face-detection object-eraser-colorize inpaint-hq \

         upscale-enhance blip-image-captioning photo-restoration ocr transcription \
         stem-separation; do
  curl -sX POST -H "Authorization: Bearer $KEY" \
    http://localhost:1349/api/v1/admin/features/$b/install
done
```

每次调用都会返回 `202`，并带有 `jobId` 和 `queued` 标志：立即开始的那个为 `false`，其余为 `true`。已经安装的功能包会返回 `409`，可以安全忽略，因此这个循环可以重复运行。轮询 `GET /api/v1/features` 获取进度；运行结束时每个功能包都会显示 `installed`。

有两件事需要提前了解。`ocr` 功能包会运行主机兼容性预检，并拒绝低于其签名最低要求的主机，因此它可能失败，而其他七个成功（参见[准确的 OCR 运行时安装](#accurate-ocr-runtime-installation)）。另外，只要有安装正在进行，`POST /api/v1/admin/features/reset` 就会返回 `409`，因此进行到一半的运行必须完成，或者必须重启容器，才能清空环境。

应用容器上的 `AI_PRELOAD_BUNDLES` 会在启动时排队同样的安装，而 `snapotter-features preload --bundles all` 会在运行中的容器里执行一次，两者都不需要管理员密钥（参见 [AI 工具](/zh-CN/guide/configuration#ai-tools)）。

### 准确的 OCR 运行时安装 {#accurate-ocr-runtime-installation}

准确的 OCR 包是官方 Linux amd64 或 Linux arm64 容器的特定于平台的运行时。两个构建都使用 Python 3.12。两个构建都通过 ONNX Runtime 的 `CPUExecutionProvider` 运行 RapidOCR，因此同一包可在仅 CPU 和 NVIDIA Docker 主机上运行。准确的运行时需要至少 4 GiB 的有效内存：配置的容器 cgroup 限制，否则为主机内存。低于该签名兼容性最低值的系统在下载前会被拒绝。此要求不适用于内置 Fast OCR。Bare-metal 构建被拒绝，因为它们的 libc 和 Python ABI 无法安全推断；当主机提供 Tesseract 和 Ghostscript 时，Fast OCR 保持可用。Fast 支持 `auto`、`en`、`de`、`es`、`fr`、`zh` 和 `ja`，但不支持韩语（`ko`）和阿拉伯语（`ar`）。因此，韩语和阿拉伯语需要受支持的精确运行时以及 `balanced` 或 `best` 层级；不受支持的主机会收到明确的不兼容响应，而不是静默回退到 Fast。

可选工件大约压缩 208-234 MiB 并提取 409-488 MiB，具体取决于架构。签名索引绑定安装程序强制执行的精确压缩和提取字节计数。内置 Tesseract 在官方镜像上增加了约 25 MiB，并且不需要 `/data/ai` 中的文件。

在线安装会获取已签名的版本索引以及当前平台的精确内容寻址工件。SnapOtter 在原子激活新一代之前验证 Ed25519 索引签名、工件大小、SHA-256 摘要、模型摘要、路径、文件模式和暂存 smoke test。失败的安装会使之前的健康生成保持活动状态。

对于气隙安装，请将版本的 `ocr-runtime-index.json` 和匹配的 OCR 运行时存档上传到 `POST /api/v1/admin/features/import`，多部分字段分别名为 `index` 和 `archive`。离线导入应用与在线安装相同的签名、哈希、提取、兼容性和冒烟测试检查；没有可信签名索引的存档将被拒绝。

---

## 抠图 {#background-removal}

**工具路由：** `remove-background`  
**模型：** 采用 BiRefNet（默认）或 U2-Net 变体的 rembg

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `model` | string | - | 模型变体（可选覆盖） |
| `backgroundType` | string | `"transparent"` | 其一：`transparent`、`color`、`gradient`、`blur`、`image` |
| `backgroundColor` | string | - | 纯色背景的十六进制颜色 |
| `gradientColor1` | string | - | 第一个渐变颜色 |
| `gradientColor2` | string | - | 第二个渐变颜色 |
| `gradientAngle` | number | - | 渐变角度（度） |
| `blurEnabled` | boolean | - | 启用背景模糊效果 |
| `blurIntensity` | number (0-100) | - | 模糊强度 |
| `shadowEnabled` | boolean | - | 为主体启用投影 |
| `shadowOpacity` | number (0-100) | - | 阴影不透明度 |
| `outputFormat` | string | - | 输出格式：`png`、`webp` 或 `avif` |
| `edgeRefine` | integer (0-3) | - | 边缘细化级别 |
| `decontaminate` | boolean | - | 移除边缘的颜色溢出 |

## 背景替换 {#background-replace}

**工具路由：** `background-replace`  
**模型：** rembg / BiRefNet（与 remove-background 共享）

移除背景并将其替换为纯色或渐变。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `backgroundType` | `"color"` \| `"gradient"` | `"color"` | 背景模式 |
| `color` | string | `"#ffffff"` | 背景十六进制颜色（当 `backgroundType` 为 `color` 时） |
| `gradientColor1` | string | - | 第一个渐变十六进制颜色 |
| `gradientColor2` | string | - | 第二个渐变十六进制颜色 |
| `gradientAngle` | integer (0-360) | `180` | 渐变角度（度） |
| `feather` | integer (0-20) | `0` | 边缘羽化半径 |
| `format` | `"png"` \| `"webp"` | `"png"` | 输出格式 |

## 背景模糊 {#blur-background}

**工具路由：** `blur-background`  
**模型：** rembg / BiRefNet（与 remove-background 共享）

在保持主体清晰的同时模糊背景。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `intensity` | integer (1-100) | `50` | 模糊强度 |
| `feather` | integer (0-20) | `0` | 边缘羽化半径 |
| `format` | `"png"` \| `"webp"` | `"png"` | 输出格式 |

## 图像放大 {#image-upscaling}

**工具路由：** `upscale`  
**模型：** RealESRGAN（不可用时回退到 Lanczos）

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `scale` | number | `2` | 放大倍数 |
| `model` | string | `"auto"` | 模型变体 |
| `faceEnhance` | boolean | `false` | 应用 GFPGAN 人脸增强处理 |
| `denoise` | number | `0` | 降噪强度 |
| `format` | string | `"auto"` | 输出格式覆盖 |
| `quality` | number | `95` | 输出质量（1-100） |

## OCR / 文本提取 {#ocr-text-extraction}

**工具路由：** `ocr`  
**模型：** Tesseract（`fast`）；使用 PP-OCRv6 小型模型的 RapidOCR（`balanced`）；使用 PP-OCRv6 中型模型并带有校准变体评分的 `best`

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `quality` | `"fast"` \| `"balanced"` \| `"best"` | 动态 | 处理层级。省略 quality 时会按 `best`、`balanced`、`fast` 的顺序选择可用的最高层级。韩语和阿拉伯语绝不会选择 `fast`；在没有可用的精确层级时，会返回精确运行时的安装或兼容性错误 |
| `language` | string | `"auto"` | 语言：`auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`ar`。快速层不支持 `ko` 和 `ar` |
| `enhance` | boolean | 取决于层级 | 提高局部对比度。快速层直接应用；精确层级只有在校准评分能改善 OCR 时才保留该变体。Best 默认开启 |
| `engine` | string | - | 已弃用的兼容性别名。将 `tesseract` 映射到 `fast`，并将旧版 `paddleocr` 值映射到 `balanced`；它不会加载 PaddlePaddle |

返回提取的文本以及来源元数据：引擎、请求的和实际的质量、设备、提供商、降级状态、警告，以及适用时的精确运行时/模型版本。显式指定的质量层级绝不会回退到其他层级。如果 `balanced` 或 `best` 不可用，API 会返回 `FEATURE_NOT_INSTALLED` 或 `FEATURE_INCOMPATIBLE`，而不是静默运行 `fast`。显式指定 Fast 或旧版 `tesseract` 并搭配韩语或阿拉伯语时，会在作业入队前返回 `FEATURE_INCOMPATIBLE`、`compatibilityReason`: `fast-korean-unsupported` 或 `fast-arabic-unsupported` 以及精确包的指引。

## PDF 文字识别 {#pdf-ocr}

**工具路由：** `ocr-pdf`  
**模型：** 与图像 OCR 相同的档次体系

使用 AI 驱动的 OCR 逐页从扫描的 PDF 文档中提取文本。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `quality` | `"fast"` \| `"balanced"` \| `"best"` | 动态 | 处理层级。省略 quality 时会按 `best`、`balanced`、`fast` 的顺序选择可用的最高层级。韩语和阿拉伯语绝不会选择 `fast`；在没有可用的精确层级时，会返回精确运行时的安装或兼容性错误 |
| `language` | string | `"auto"` | 语言：`auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`ar`。快速层不支持 `ko` 和 `ar` |
| `pages` | string | `"all"` | 页面选择：`"all"`、`"1-3"`、`"1,3,5"` |
| `enhance` | boolean | 取决于层级 | 提高局部对比度。快速层直接应用；精确层级只有在校准评分能改善 OCR 时才保留该变体。Best 默认开启 |
| `engine` | string | - | 已弃用的兼容性别名。将 `tesseract` 映射到 `fast`，并将旧版 `paddleocr` 值映射到 `balanced`；它不会加载 PaddlePaddle |

同样的不降级与韩语和阿拉伯语兼容性规则也适用于 PDF OCR。PDF 页面在识别前会先栅格化，单次请求最多可选择 `MAX_OCR_PDF_PAGES` 页（默认 50；0 表示不限制）。

## 人脸 / PII 模糊 {#face-pii-blur}

**工具路由：** `blur-faces`  
**模型：** MediaPipe 人脸检测

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `blurRadius` | number (1-100) | `30` | 高斯模糊半径 |
| `sensitivity` | number (0-1) | `0.5` | 检测置信度阈值 |

## 人脸增强 {#face-enhancement}

**工具路由：** `enhance-faces`  
**模型：** GFPGAN、CodeFormer

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `model` | `"auto"` \| `"gfpgan"` \| `"codeformer"` | `"auto"` | 增强模型 |
| `strength` | number (0-1) | `0.8` | 增强强度 |
| `sensitivity` | number (0-1) | `0.5` | 人脸检测阈值 |
| `onlyCenterFace` | boolean | `false` | 仅增强最居中的人脸 |

## AI 上色 {#ai-colorization}

**工具路由：** `colorize`  
**模型：** DDColor（回退到 OpenCV DNN）

将黑白或灰度照片转换为全彩。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `intensity` | number (0-1) | `1.0` | 色彩饱和度强度 |
| `model` | `"auto"` \| `"ddcolor"` \| `"opencv"` | `"auto"` | 模型变体 |

## 噪点去除 {#noise-removal}

**工具路由：** `noise-removal`  
**模型：** SCUNet（分档降噪流水线）

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `tier` | `"quick"` \| `"balanced"` \| `"quality"` \| `"maximum"` | `"balanced"` | 处理档次 |
| `strength` | number (0-100) | `50` | 降噪强度 |
| `detailPreservation` | number (0-100) | `50` | 保留多少细节；数值越高保留的纹理越多 |
| `colorNoise` | number (0-100) | `30` | 彩色噪点抑制强度 |
| `format` | string | `"original"` | 输出格式：`original`、`png`、`jpeg`、`webp`、`avif`、`jxl` |
| `quality` | number (1-100) | `90` | 输出编码质量 |

## 红眼消除 {#red-eye-removal}

**工具路由：** `red-eye-removal`

检测人脸关键点，定位眼部区域，并校正红色通道过饱和。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `sensitivity` | number (0-100) | `50` | 红色像素检测阈值 |
| `strength` | number (0-100) | `70` | 校正强度 |
| `format` | string | - | 输出格式覆盖（可选） |
| `quality` | number (1-100) | `90` | 输出质量 |

## 照片修复 {#photo-restoration}

**工具路由：** `restore-photo`

针对老旧或受损照片的多步流水线：划痕/撕裂检测与修复、人脸增强、降噪，以及可选的上色。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `scratchRemoval` | boolean | `true` | 检测并修复划痕、撕裂 |
| `faceEnhancement` | boolean | `true` | 应用人脸增强处理 |
| `fidelity` | number (0-1) | `0.7` | 人脸增强强度（越高越保守） |
| `denoise` | boolean | `true` | 应用降噪处理 |
| `denoiseStrength` | number (0-100) | `25` | 降噪强度 |
| `colorize` | boolean | `false` | 修复后进行上色 |
| `colorizeStrength` | number (0-100) | `85` | 上色强度 |

## 护照照片 {#passport-photo}

**工具路由：** `passport-photo`  
**模型：** MediaPipe 人脸关键点 + BiRefNet 抠图

两阶段工作流：分析（检测人脸 + 移除背景），然后生成（裁剪、缩放、平铺）。支持横跨 6 个地区的 37+ 个国家/地区。

### 阶段 1：分析 {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

接受一个图像文件（multipart）。返回人脸关键点数据、一张 base64 预览图，以及图像尺寸。

### 阶段 2：生成 {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

接受一个 JSON 主体，其中包含阶段 1 的结果加上生成设置：

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `jobId` | string | （必填） | 来自阶段 1 的作业 ID |
| `filename` | string | （必填） | 来自阶段 1 的原始文件名 |
| `countryCode` | string | （必填） | ISO 国家/地区代码（例如 `US`、`GB`、`IN`） |
| `documentType` | string | `"passport"` | 证件类型 |
| `bgColor` | string | `"#FFFFFF"` | 背景颜色十六进制 |
| `printLayout` | string | `"none"` | 打印排版：`none`、`4x6`、`a4`、`letter` |
| `maxFileSizeKb` | number | `0` | 最大文件大小（KB）（0 = 无限制） |
| `dpi` | number (72-1200) | `300` | 输出 DPI |
| `customWidthMm` | number | - | 自定义宽度（毫米）（覆盖国家/地区规格） |
| `customHeightMm` | number | - | 自定义高度（毫米）（覆盖国家/地区规格） |
| `zoom` | number (0.5-3) | `1` | 缩放系数 |
| `adjustX` | number | `0` | 水平位置调整 |
| `adjustY` | number | `0` | 垂直位置调整 |
| `landmarks` | object | （必填） | 来自阶段 1 的关键点 |
| `imageWidth` | number | （必填） | 来自阶段 1 的图像宽度 |
| `imageHeight` | number | （必填） | 来自阶段 1 的图像高度 |
| `clientJobId` | string | （自动生成） | 你自己的作业 ID，用于进度流 |

生成作为排队作业运行：在同步等待窗口内完成时返回 `200` 并附带结果，超出窗口后返回 `202` 并附带作业 ID。详情参见[护照照片](/zh-CN/tools/image/passport-photo#phase-2-generate)。

## 对象擦除（图像修复） {#object-erasing-inpainting}

**工具路由：** `erase-object`  
**模型：** 通过 ONNX Runtime 运行的 LaMa

蒙版作为**第二个文件部分**发送（字段名 `mask`），而不是作为 base64。蒙版中的白色像素表示要擦除的区域。`format` 和 `quality` 设置作为顶层表单字段发送。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `file` | file | （必填） | 源图像（multipart） |
| `mask` | file | （必填） | 蒙版图像（multipart，字段名 `mask`，白色 = 擦除） |
| `format` | string | `"auto"` | 输出格式：`auto`、`png`、`jpg`、`jpeg`、`webp`、`tiff`、`gif`、`avif`、`heic`、`heif`、`jxl` |
| `quality` | integer (1-100) | `95` | 输出质量 |

当有 NVIDIA GPU 可用时启用 CUDA 加速。

## AI 画布扩展 {#ai-canvas-expand}

**工具路由：** `ai-canvas-expand`  
**模型：** 基于 LaMa 的外扩

向任意方向扩展图像画布，并用与现有图像相匹配的 AI 生成内容填充新增区域。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `extendTop` | integer | `0` | 顶部扩展的像素数 |
| `extendRight` | integer | `0` | 右侧扩展的像素数 |
| `extendBottom` | integer | `0` | 底部扩展的像素数 |
| `extendLeft` | integer | `0` | 左侧扩展的像素数 |
| `tier` | `"fast"` \| `"balanced"` \| `"high"` | `"balanced"` | 质量档次 |
| `format` | string | `"auto"` | 输出格式：`auto`、`png`、`jpg`、`jpeg`、`webp`、`tiff`、`gif`、`avif`、`heic`、`heif`、`jxl` |
| `quality` | integer (1-100) | `95` | 输出质量 |

至少有一个扩展方向必须大于 0。

## 智能裁剪 {#smart-crop}

**工具路由：** `smart-crop`  
**模型：** MediaPipe 人脸检测（仅人脸模式）

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `mode` | string | `"subject"` | 裁剪策略：`subject`、`face`、`trim` |
| `strategy` | `"attention"` \| `"entropy"` | `"attention"` | 主体模式的策略 |
| `width` | integer | - | 输出宽度 |
| `height` | integer | - | 输出高度 |
| `padding` | integer (0-50) | `0` | 主体周围的内边距百分比 |
| `facePreset` | string | `"head-shoulders"` | 当 `mode=face` 时的预设取景 |
| `sensitivity` | number (0-1) | `0.5` | 人脸检测阈值 |
| `threshold` | integer (0-255) | `30` | 背景检测阈值（trim 模式） |
| `padToSquare` | boolean | `false` | 将裁剪结果补齐为正方形 |
| `padColor` | string (`#rrggbb`) | `"#ffffff"` | 正方形补齐的背景颜色 |
| `targetSize` | integer | - | 补齐输出的目标尺寸（像素） |
| `quality` | integer (1-100) | - | 输出质量 |

旧版 `mode` 值 `attention` 和 `content` 仍被接受，并分别映射到 `subject` 和 `trim`。

**人脸预设：**

| 预设 | 最适合 |
|--------|---------|
| `closeup` | 头像特写 |
| `head-shoulders` | 个人资料照片 |
| `upper-body` | LinkedIn / 正式照 |
| `half-body` | 完整上半身 |

## 音频转写 {#transcribe-audio}

**工具路由：** `transcribe-audio`  
**模型：** faster-whisper

将语音转换为文本。支持纯文本、SRT 和 VTT 输出格式。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `language` | string | `"auto"` | 语言：`auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`id`、`th`、`vi` |
| `model` | `"tiny"` \| `"base"` \| `"small"` \| `"medium"` | `"small"` | Whisper 模型大小：`tiny`、`base`、`small`、`medium`。转录包中仅附带 `small`；其他大小需要在 `<MODELS_PATH>/faster-whisper-<size>` 下放置模型目录，或设置 `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`，并且在 CPU 上更慢 |
| `outputFormat` | `"txt"` \| `"srt"` \| `"vtt"` | `"txt"` | 输出格式 |

## 自动字幕 {#auto-subtitles}

**工具路由：** `auto-subtitles`  
**模型：** faster-whisper（从视频中提取音频，然后转写）

从视频的音轨生成字幕文件。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `language` | string | `"auto"` | 语言：`auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`id`、`th`、`vi` |
| `format` | `"srt"` \| `"vtt"` | `"srt"` | 输出字幕格式 |

## PNG 透明度修复 {#png-transparency-fixer}

**工具路由：** `transparency-fixer`  
**模型：** BiRefNet HR-matting（2048x2048 分辨率）

修复"伪透明"PNG，即背景已被移除但残留了毛边、光晕或半透明杂影。使用 BiRefNet 的高分辨率抠图模型生成干净的 alpha 通道，然后应用可配置的去边处理以移除边缘的颜色污染。

**OOM 回退链：** 如果 BiRefNet HR-matting 超出可用内存，工具会自动回退到 `birefnet-general`，然后回退到 `u2net`。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `defringe` | number (0-100) | `30` | 边缘去边强度，用于移除颜色污染 |
| `outputFormat` | `"png"` \| `"webp"` | `"png"` | 输出图像格式 |
| `removeWatermark` | boolean | `false` | 应用水印移除预处理（中值滤波） |

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/transparency-fixer \
  -H "Authorization: Bearer <token>" \
  -F "file=@fake-transparent.png" \
  -F 'settings={"defringe":30,"outputFormat":"png"}'
```

---

## 具备可选 AI 能力的工具 {#tools-with-optional-ai-capabilities}

以下工具并非 Python 边车工具，但在启用某些选项时会使用 AI 功能。

### 图像增强 {#image-enhancement}

**工具路由：** `image-enhancement`  
**引擎：** 基于分析（Sharp 直方图与统计）

分析图像并对曝光、对比度、白平衡、饱和度、锐度和噪点应用自动校正。支持特定场景模式。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `mode` | `"auto"` \| `"portrait"` \| `"landscape"` \| `"low-light"` \| `"food"` \| `"document"` | `"auto"` | 用于微调校正的场景模式 |
| `intensity` | number (0-100) | `50` | 整体校正强度 |
| `corrections.exposure` | boolean | `true` | 应用曝光校正 |
| `corrections.contrast` | boolean | `true` | 应用对比度校正 |
| `corrections.whiteBalance` | boolean | `true` | 应用白平衡校正 |
| `corrections.saturation` | boolean | `true` | 应用饱和度校正 |
| `corrections.sharpness` | boolean | `true` | 应用锐度校正 |
| `corrections.denoise` | boolean | `true` | 应用降噪 |
| `deepEnhance` | boolean | `false` | 通过 SCUNet 启用 AI 噪点去除（需要 `upscale-enhance` 功能包） |

在 `POST /api/v1/tools/image/image-enhancement/analyze` 处还提供一个额外的分析端点，它返回检测到的校正而不实际应用它们。

### 内容感知缩放（接缝裁剪） {#content-aware-resize-seam-carving}

**工具路由：** `content-aware-resize`  
**引擎：** Go `caire` 二进制文件（非 Python，无 GPU 收益）

通过移除或插入低能量接缝智能地缩放图像，保留重要内容。每条边最多可放大到原始尺寸的 2 倍。

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `width` | number | - | 目标宽度 |
| `height` | number | - | 目标高度 |
| `protectFaces` | boolean | `false` | 保护检测到的人脸区域（需要 `face-detection` 功能包） |
| `blurRadius` | number (0-20) | `4` | 用于能量计算的预模糊 |
| `sobelThreshold` | number (1-20) | `2` | 边缘敏感度阈值 |
| `square` | boolean | `false` | 强制正方形输出 |
