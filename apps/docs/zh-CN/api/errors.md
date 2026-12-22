---
title: "错误码"
description: "错误响应体的结构、稳定的错误码，以及每种错误的处理方式。"
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: 6d05cd27be83
i18n_hash_version: 2
---

# 错误码 {#error-codes}

每个 JSON 错误响应都具有相同的结构：

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| 字段 | 是否始终存在 | 含义 |
|-------|----------------|---------|
| `error` | 是 | 供人阅读的消息，可以安全地展示给用户。请勿解析它。 |
| `code` | 是 | 稳定的、机器可读的错误码。请根据它进行分支处理。 |
| `requestId` | 是 | 服务器为本次请求分配的 ID。报告问题时请附上它，它与服务器日志相对应。 |
| `details` | 有时 | 部分 4xx 错误的更多上下文，例如校验消息。 |

消息可能会在不同版本之间变化，错误码则不会，因此请基于 `code` 编写客户端逻辑。

## 由 HTTP 状态码得出的错误码 {#status-codes}

当路由没有设置自己的错误码时，服务器会根据状态码推导出一个：

| HTTP 状态码 | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

其他任何 4xx 都回退为 `BAD_REQUEST`，其他任何 5xx 回退为 `INTERNAL_ERROR`。

路由可以设置更具体的错误码，此时响应会携带该错误码。例如，某个工具因缺少 AI 功能包而无法运行时，会返回与该功能相关的错误码。这些错误码会在引发它们的功能处说明。

## 身份验证与访问 {#auth-codes}

| `code` | 状态码 | 处理方式 |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | 发送带有会话令牌或 API 密钥的 `Authorization: Bearer <token>`（`si_...`）。 |
| `FORBIDDEN` | 403 | 凭据有效，但缺少相应权限。请向管理员申请该权限。 |
| `MUST_CHANGE_PASSWORD` | 403 | 该账户必须先修改密码，才能调用其他端点。请使用会话令牌调用 `POST /api/auth/change-password`，然后重试。 |
| `USER_DISABLED` | 403 | 该账户已被禁用，需要管理员重新启用。 |
| `LOGIN_THROTTLED` | 429 | 登录失败次数过多。请稍后再试。 |
| `VALIDATION_ERROR` | 400 | 请求体或参数未通过校验。`details` 会指出具体问题。 |

首次运行时的管理员账户为 `admin`，密码为 `admin`，除非 `DEFAULT_USERNAME` 或 `DEFAULT_PASSWORD` 修改了它。除非设置了 `SKIP_MUST_CHANGE_PASSWORD`，否则在密码被修改之前，该账户的每次调用都会得到 `MUST_CHANGE_PASSWORD`。

## 任务 {#job-codes}

失败的任务会在任务本身上报告原因，而不是通过 HTTP 错误。请读取 `error.code` 和 `error.message`，它们位于 `GET /api/v1/jobs/{jobId}` 中。参见[进度跟踪](/zh-CN/api/rest#progress-tracking)。

当失败由 worker 产生时，失败的任务会保留 `error.code` 和 `error.httpStatus`：工具输入错误（400）、输入已消失（`INPUT_MISSING`，410）、处理超时（`PROCESSING_TIMEOUT`，422）、存储名称被拒绝（`INVALID_STORED_NAME`，400），或服务器故障（5xx）。等待该任务的路由也会返回相同的状态和 code。其他失败只携带消息，路由返回 `422 Processing failed`。

::: info 升级说明
在此更改之前，因 4xx 错误而失败的 worker 只保留消息，因此 `INPUT_MISSING`、`PROCESSING_TIMEOUT` 和 `INVALID_STORED_NAME` 都会以 `422 Processing failed` 返回，且没有 `code`。请根据 `code` 而不是状态进行判断：现在会传递作者设定的状态，以及相应的 code。
:::

| `code` | 含义 | 处理方式 |
|--------|--------|------------|
| `CANCELED` | 任务已被用户取消。它不是 HTTP 状态码。进度事件会携带带有此错误码的 `phase: failed`。 | 将其视为用户取消，请勿自动重试。 |
| `INPUT_MISSING` | 输入在任务运行之前已被删除。 | 重新上传文件。 |
| `ENGINE_UNAVAILABLE` | 服务器上所需的引擎无法启动。 | 请在管理员修复安装后重试。 |
| `JOB_STALLED` | 不会返回给客户端，仅用于标记服务器的错误报告。工作进程丢失任务锁的次数超过了队列允许的上限，通常是因为服务器重启，或内存或 CPU 不足。任务会以一条表示已被中断的消息失败。 | 重试。如果持续发生，请为服务器增加内存，或调低 `CONCURRENT_JOBS`。 |

## 身份验证与 MFA {#mfa-codes}

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | MFA 策略要求注册，而此实例无法为用户注册（没有企业许可证）。已获许可的实例会返回 200 和 `requiresMfaEnrollment: true`，并引导用户完成注册。 | 请勿重试。管理员需要修改策略，或使用离线恢复 CLI。 |
| `MFA_POLICY_UNAVAILABLE` | 503 | 服务器在登录期间无法读取 MFA 策略。 | 稍后重新登录。 |
| `INVALID_CODE` | 401 | TOTP 或恢复码错误。 | 请用户提供新的验证码后重试。多次失败会以 `MFA_ATTEMPTS_EXHAUSTED` 结束。 |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | 错误的验证码次数过多。该质询已被丢弃。 | 重新开始登录以获取新的质询。 |
| `MFA_EXPIRED` | 401 | MFA 或注册质询已过期或不匹配。 | 重新开始登录。 |
| `MFA_NOT_CONFIGURED` | 401 | 该账户没有 TOTP 密钥，因此无法校验验证码。 | 在使用验证码登录之前先注册 MFA。 |
| `MFA_ALREADY_ENABLED` | 409 | 该账户已启用 MFA。 | 请勿再次注册。 |
| `NO_PHOTOS_FOUND` | 400 | 页面中未检测到独立照片。 | 请降低背景阈值或照片最小尺寸，然后重试。 |
| `NO_PENDING_ENROLLMENT` | 400 | 收到了注册确认，但没有待处理的注册。 | 请先调用注册端点。 |
| `MFA_NOT_ENABLED` | 400 | 该操作需要开启 MFA，而此用户未开启。 | 跳过该操作，或先启用 MFA。 |
| `MFA_DECRYPTION_FAILED` | 500 | 已存储的 TOTP 密钥无法解密。 | 需要运维人员处理。这通常意味着加密密钥已更改。请检查 `DATA_ENCRYPTION_KEY` 和 `DATA_ENCRYPTION_KEY_PREVIOUS`。 |
| `DECRYPTION_FAILED` | 500 | 已存储的值（设置、webhook 认证头或 TOTP 密钥）无法解密。 | 同上，需要运维人员处理。请勿重试。 |
| `IDLE_TIMEOUT` | 401 | 会话在一段时间不活动后已过期。 | 重新登录。 |
| `INVALID_PASSWORD` | 401 | 修改密码时，当前密码错误。 | 请用户提供当前密码。 |
| `PASSWORD_CHANGED` | 409 | 在此请求运行期间，密码已在另一个会话中被修改，或被管理员重置。 | 重新登录。 |
| `OIDC_NO_PASSWORD` | 400 | 对通过 SSO 创建的账户请求了修改或重置密码。 | 引导用户前往身份提供商。 |

## OIDC {#oidc-codes}

登录期间的 OIDC 失败不会返回 JSON 响应体。登录路由会以通用的原因重定向到登录页，审计日志会记录错误码。当无法连接到身份提供商时，登出路由仍会结束本地会话。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | 无（重定向） | 颁发者 URL 为 `http`，但 `EXTERNAL_URL` 为 `https`，因此客户端拒绝执行发现。 | 管理员：通过 `https` 提供颁发者服务，或通过 `http` 运行该实例。 |
| `OIDC_DISCOVERY_TIMEOUT` | 无（重定向） | 颁发者的发现请求超时。 | 检查服务器能否连接到颁发者，然后重试。 |
| `OIDC_DISCOVERY_FAILED` | 无（重定向） | 发现因其他原因失败。 | 检查颁发者 URL 和服务器的出站访问。 |
| `OIDC_END_SESSION_INVALID` | 无（登出继续） | 身份提供商的 `end_session_endpoint` 不是有效的 URL。本地会话仍会被清除。 | 管理员：修复提供商的元数据。 |
| `OIDC_END_SESSION_SCHEME` | 无（登出继续） | `end_session_endpoint` 使用了服务器不允许的协议。本地会话仍会被清除。 | 管理员：修复提供商的元数据。 |

## SAML {#saml-codes}

SAML 失败不会设置 `code`。断言失败时会重定向到登录页并附带 `saml_auth_failed`，原因会记录在 `SAML_LOGIN_FAILED` 审计事件中。

## SCIM {#scim-codes}

SCIM 路由返回 RFC 7644 错误信封（`schemas`、`detail`、`status`，有时还有 `scimType`）。大多数故障不设置 `code`；许可拒绝会添加 `ENTERPRISE_REQUIRED`。请根据 HTTP 状态以及存在时的 `code` 进行分支。

## 团队、角色和用户 {#team-role-codes}

团队名称或角色名称重复时会返回通用的 `CONFLICT`，团队或角色不存在时会返回 `NOT_FOUND`。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | 调用者的角色不允许此更改。目标的权限高于调用者，角色是内置的，或请求授予了调用者本身不具备的权限。 | 请勿重试。请向权限更高的用户求助。 |
| `UNKNOWN_ROLE` | 400 | 该角色 ID 与现有角色不匹配。 | 修正角色 ID。可列出角色来查找。 |
| `UNKNOWN_TEAM` | 400 | 该团队 ID 与现有团队不匹配。 | 修正团队 ID。 |
| `SELF_DEMOTE` | 400 | 管理员试图移除自己的管理员角色。 | 请另一位管理员进行此更改。 |
| `SELF_DELETE` | 400 | 管理员试图删除自己的账户。 | 请另一位管理员删除。 |
| `LAST_ADMIN` | 用户路由为 400，GDPR 清除路由为 409 | 该更改会导致没有任何管理员，或清除了包含所有管理员的团队。 | 请先将另一位用户设为管理员。 |
| `USER_LIMIT_REACHED` | 403 | 实例已达到其 `MAX_USERS` 上限。 | 移除一位用户，或调高 `MAX_USERS`。 |

## 计划管道 {#schedule-codes}

`/api/v1/schedules` 路由使用以下代码。文件夹路径相对于运维人员设置的 `WATCH_FOLDERS_ROOT`。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | 服务器未设置 `WATCH_FOLDERS_ROOT`，因此无法创建、编辑或运行计划。列出和暂停仍可使用。 | 请管理员设置 `WATCH_FOLDERS_ROOT` 并重启。 |
| `INVALID_CRON` | 400 | cron 表达式不是五个有效字段，或指定了一个永远不会出现的日期。 | 使用 `minute hour day-of-month month day-of-week`，例如 `0 2 * * *`。 |
| `INVALID_TIMEZONE` | 400 | 时区不是 IANA 名称。 | 使用 `Europe/Berlin` 这样的名称，或 `UTC`。 |
| `INVALID_WATCH_FOLDER` | 400 | 文件夹为空、是绝对路径、是隐藏文件夹、包含 `..`，或不是目录。 | 发送普通的相对路径，例如 `incoming`。 |
| `WATCH_FOLDERS_OVERLAP` | 400 | 输入和输出文件夹相同，或其中一个位于另一个内部。 | 选择两个相互独立的文件夹。 |
| `WATCH_FOLDER_ESCAPE` | 400 | 文件夹解析到了 `WATCH_FOLDERS_ROOT` 之外。 | 请把文件夹放在根目录之内。 |
| `WATCH_FOLDER_SYMLINK` | 400 | 文件夹或 `.processed` 是符号链接。 | 请使用真实目录。 |
| `WATCH_FOLDER_NOT_FOUND` | 400 | 文件夹不存在，且无法创建。 | 请检查路径和根目录的权限。 |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` 无法创建、不存在，或不是目录。 | 请管理员修正根目录的路径和权限。 |
| `SCHEDULE_RUNNING` | 409 | 此计划已有一次运行正在进行。 | 等待其完成后再运行。 |
| `LIMIT_REACHED` | 400 | 该用户的计划数量已达上限。 | 删除一个不再使用的计划。 |

## 功能与 AI 功能包 {#feature-codes}

需要可选 AI 功能包的工具、批处理运行和流水线会使用这些错误码。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409，或来自智能裁剪人脸模式的 400 | 该工具，或流水线或批处理中的某一步，需要尚未安装的功能包。响应体包含 `feature`（功能包 ID）和 `featureName`。 | 在设置中安装该功能包，然后重试。 |
| `FEATURE_CPU_UNSUPPORTED` | 409 | 安装或离线导入被拒绝，因为该功能包的 x86-64 库需要 AVX，而此服务器的 CPU 不支持。没有下载或安装任何内容。响应体包含 `feature`（功能包 ID）和 `reason`（`cpu-no-avx`）。`GET /api/v1/features` 会用 `compatibility: "incompatible"` 和 `compatibilityReason: "cpu-no-avx"` 报告同一个功能包。 | 在支持 AVX 的 CPU 或 arm64 上运行 SnapOtter。其他功能包仍可安装。 |
| `FEATURE_INSTALL_BUSY` | 409 | 取消请求被拒绝，因为安装程序正在写入共享的 AI 环境，在此时停止会破坏所有已安装的 AI 工具。 | 等待安装完成，如果不想要该功能包，再将其卸载。 |
| `install-lock-perms` | 503 | 数据卷上的 AI 安装锁文件属于其他用户，且任何人都可访问，因此安装程序不会获取该锁。 | 由管理员调整数据卷的所有权，使 `PUID` 和 `PGID` 与应用用户一致，或删除 `<data>/ai/install.flock`，然后重试。 |
| `FEATURE_INCOMPATIBLE` | 501，或在快速 OCR 收到无法识别的语言时为 400 | 已安装的功能无法满足所请求的质量或语言。 | 更改设置，或安装支持它的功能包。 |
| `ENGINE_UNAVAILABLE` | 503 | 所需的引擎无法启动，或在请求通过校验后 OCR 运行时被移除。 | 请在管理员修复或重新安装该功能后重试。 |
| `BROWSER_NOT_AVAILABLE` | 503 | 未安装 Chromium，因此 HTML 转图片无法运行。 | 请管理员安装该浏览器。 |
| `BROWSER_CRASHED` | 503 | 截图浏览器在渲染时崩溃。 | 重试该请求。 |

## 工具 {#tool-codes}

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | 上传的输入在任务运行之前已被删除。 | 重新上传文件并提交任务。 |
| `ANALYSIS_EXPIRED` | 410 | 证件照分析在生成之前已过期。 | 重新分析照片，然后再生成。 |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | 背景移除结果在后续步骤之前已过期。 | 重新移除背景。 |
| `NOT_ANIMATED` | 400 | 移除 GIF 背景收到了静态图片。 | 静态图片请使用移除背景。 |
| `TOO_MANY_FRAMES` | 400 | 动画的帧数超过了服务器允许的上限（`GIF_BG_MAX_FRAMES`）。 | 发送更短的动画，或请管理员调高该上限。 |
| `TOO_MANY_PIXELS` | 400 | 动画的画布尺寸乘以帧数超过了服务器的限制：移除 GIF 背景为 268,402,689 像素（16383 x 16383），其他动画工具则为 GIF 工作负载上限。 | 发送更少的帧或更小的动画。 |
| `MULTI_FRAME_UNSUPPORTED` | 400 | AI 图片工具收到了多页 TIFF 或动画 GIF、WebP，而输出格式会保留每一帧。这些工具的模型一次只处理一张图片。 | 将文件拆分为单独的图片。如果工具有输出格式设置，选择 PNG 等静态格式则只会处理第一帧。 |
| `IMAGE_TOO_LARGE` | 400 | 图片的像素数超过了解码器可接受的范围。 | 发送更小的图片。 |
| `SVG_TOO_COMPLEX` | 400 | SVG 未能在 `JOB_TIMEOUT_FAST_S` 内完成栅格化。常见原因是对 `<use>` 重复的形状应用了滤镜，因为每个副本都会重绘一次滤镜。 | 简化滤镜或重复的形状，或请管理员调高该上限。 |
| `RESULT_TOO_LARGE` | 400 | 这些设置会生成超出编码器或像素限制所允许的更大图片。 | 使用更小的图片，或能生成更小结果的设置。 |
| `DPI_UNSUPPORTED_FORMAT` | 400 | 设置图片 DPI 收到了 WebP、GIF、AVIF 或 JXL 文件，而这些容器无法保存打印分辨率。 | 请先将图片转换为 PNG、JPEG 或 TIFF，再设置 DPI。 |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize 处理此图片时超过了引擎的时间限制。 | 尝试使用更小的图片或更大的目标尺寸。 |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice 或 pandoc 无法打开该文档。它可能已损坏、受密码保护，或实际格式与扩展名不符。 | 确认该文件能在办公软件中打开，然后重新发送。 |
| `PDF_DAMAGED` | 400 | PDF 引擎发现文档结构已损坏。 | 先用修复 PDF 处理该文件，然后重试。 |
| `PDF_PASSWORD_PROTECTED` | 400 | 该 PDF 已加密，此工具无法打开。 | 先用解锁 PDF 将其解锁。 |
| `PASSWORD_REQUIRED` | 400 | Office 文件已加密，但未提供密码。 | 输入用于打开文件的密码，然后重试。 |
| `NOT_OFFICE_PACKAGE` | 400 | 文件不是有效的 .xlsx、.docx 或 .pptx 包，或其条目已损坏。 | 确认文件能在 Office 应用中打开，保留原始扩展名后重新上传。 |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Office 包解压后超过 512 MB 的限制。 | 发送更小的文件，或删除嵌入的媒体后重试。 |
| `ENCRYPTION_UNSUPPORTED` | 400 | 不支持此 Office 文件的加密方案。 | 在 Office 应用中另存为现代的 .xlsx、.docx 或 .pptx，然后重试。 |
| `NO_AUDIO_TRACK` | 400 | 该文件没有可供音频工具使用的音频流。 | 发送包含音频的文件。 |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg 无法读取该音频或视频：找不到数据包、找不到编解码器参数、没有 `moov` atom，或遇到无法解析的数据。 | 确认该文件能在媒体播放器中播放，或重新导出，然后重试。 |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | 视频放大需要 GPU，而此服务器上没有可供 AI sidecar 使用的 GPU。 | 请在带 NVIDIA GPU 的主机上运行 SnapOtter，或用图片放大工具逐帧处理。 |
| `UPSCALE_VIDEO_LIMIT` | 400 | 片段超出了 `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` 或 `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`。消息会指明是哪一项。 | 请裁短片段、选择 2x，或请管理员调高限制。 |
| `VIDEO_FRAMES_UNREADABLE` | 400 | 视频放大无法读取视频的帧率，或无法解码任何帧。 | 请重新导出片段后再试。 |
| `SOURCE_FPS_UNKNOWN` | 400 | 无法读取源帧率，因此无法计算倍数。 | 请改用目标帧率，或将片段以可读取的帧率重新导出。 |
| `AUDIO_DURATION_UNKNOWN` | 400 | 无法读取音频时长，因此无法规划目标文件大小。 | 请改用比特率模式，或重新导出文件后重试。 |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | 为文件大小不随比特率变化的输出格式请求了目标大小：此处 Vorbis 为 VBR，FLAC 和 WAV 为无损。 | 请选择 MP3 或 M4A 输出，或切换到比特率模式。 |
| `AUDIO_TARGET_UNREACHABLE` | 400 | 目标小于音频在支持的最低比特率下能达到的大小。 | 请选择更大的目标，或先裁剪片段。 |
| `ENCODED_TEXT_INVALID` | 400 | Base64 编码 / 解码收到了不是 Base64 的输入。空白字符会被忽略，标准字母表和 URL 安全字母表都可接受。 | 检查文本中是否有多余字符或结尾被截断。 |
| `DECODED_DATA_NOT_TEXT` | 400 | 该 Base64 有效，但解码出的是二进制数据，而不是 UTF-8 文本。 | 请改用能保存为文件而不是显示文本的工具来解码。 |
| `PAGE_OUT_OF_RANGE` | 400 | 页码范围包含 PDF 中不存在的页。 | 检查页数，并发送位于其范围内的页码范围。 |
| `INVALID_PAGE_RANGE` | 400 | 页码范围的语法无效。 | 使用类似 `1-3,5` 的页码。 |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | 移除页面被要求移除所有页面。 | 至少保留一页。 |
| `NESTING_TOO_DEEP` | 400 | JSON 或 XML 的嵌套层级超过 100 层。 | 将文档扁平化，然后再转换。 |
| `IMAGE_UNDECODABLE` | 400 | 无法解码该图片，或无法读取其尺寸。文件可能已损坏，或使用了解码器不支持的编码。 | 用其他应用重新导出该图片，或先将其转换为 PNG 或 JPEG。 |
| `INVALID_SETTINGS` | 400 | 某项设置超出范围或不适用于此文件：裁剪区域超出图片、缩放尺寸为零、动画中不存在的 GIF 帧、不存在的证件照规格。`error` 文本会指出具体设置。 | 修正 `error` 中指出的设置，然后重试。 |
| `CHART_DATA_INVALID` | 400 | 图表制作器无法从文件中读取图表数据：CSV 或 JSON 无法解析、没有数值列、行数超过服务器的数据点上限，或包含负值。`error` 文本会说明具体原因。 | 发送行数在上限以内的 CSV 或 JSON，每行包含一个标签和一个大于等于零的数字。 |
| `NO_FACE_DETECTED` | 400 | 证件照在图片中未检测到人脸。 | 发送光线良好、正面清晰的照片。 |
| `TARGET_SIZE_UNREACHABLE` | 400 | 压缩或证件照的大小限制，即使缩小尺寸后也无法使文件小于所要求的大小。 | 请求更大的目标大小，或先裁剪图片。 |
| `TOO_MANY_PAGES` | 400 | OCR 被要求处理的页数超过了单个任务可处理的上限。 | 通过页码范围选择更少的页。 |
| `OCR_OUTPUT_TOO_LARGE` | 500 | 对多页 TIFF 做 OCR 时，各页读取的文本超过 1,000,000 字节，超出了单个结果可存储的大小。 | 将 TIFF 拆分为更小的文件，并分别运行 OCR。 |
| `OCR_QUEUE_FAILED` | 503 | 服务器无法将 OCR 任务加入队列，通常是因为无法访问 Redis 或队列服务。 | 请稍后重试。如果问题持续，请检查 Redis 是否正在运行且可访问。 |
| `METADATA_DAMAGED` | 400 | 编辑元数据发现图片现有的 EXIF 数据已损坏，因此无法安全地重写。 | 先用移除图片元数据清除元数据，然后再编辑。 |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML 或 Markdown 转 PDF 发现了对网络上图片、样式表或字体的引用，而服务器不会获取这些资源。 | 将资源嵌入文件中（例如使用 `data:` URI），然后重试。 |

## PDF 编辑器 {#pdf-editor-codes}

这些错误来自 `/api/v1/tools/pdf/edit-pdf` 下的 edit-pdf 路由。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|------|----------|
| `SESSION_NOT_FOUND` | 404 | 编辑会话不存在、已过期，或属于其他用户。 | 重新打开 PDF 以开始新会话。 |
| `SESSION_LIMIT` | 429 | 你已打开的编辑器会话数达到上限。 | 用 `DELETE /session/:id` 关闭一个会话，然后重试。 |
| `NO_SOURCE` | 400 | 未带会话的保存请求没有携带 PDF 文件。 | 将 PDF 作为 `file` 部分发送，或传入 `sessionId`。 |
| `INVALID_RANGE` | 400 | 检查请求中的 `from` 和 `to` 页范围无效。`details` 字段会说明原因。 | 发送文档范围内的区间，每次最多 20 页。 |
| `INVALID_OPS` | 400 | 编辑文档缺失或不符合 schema。`details` 字段会指出问题。 | 发送符合 schema 的编辑文档。 |
| `OPS_TOO_LARGE` | 413 | 编辑文档超过大小限制（`PDF_EDITOR_MAX_OPS_MB`）。 | 减少编辑内容，或请管理员调高该限制。 |
| `OPS_MISSING` | 400 | 此次保存所存储的编辑文档在作业运行前已被移除。 | 重新进行编辑并保存。 |
| `TOO_MANY_OBJECTS` | 400 | 编辑包含的对象数超过服务器允许的上限。 | 将工作拆分为多次保存，或请管理员调高该限制。 |
| `ASSET_KIND_REQUIRED` | 400 | 资源上传在 `kind` 字段之前就发送了文件。 | 先发送 `kind`，再发送文件部分。 |
| `INVALID_ASSET_KIND` | 400 | `kind` 不是可接受的资源类型之一。 | 使用 `error` 文本中列出的类型。 |
| `INVALID_ASSET` | 400 | 上传的资源为空、不是有效的 PNG 或 JPEG 图片，或证书不是 `.p12` 或 `.pfx` 文件。 | 上传类型正确的有效文件。 |
| `ASSET_TOO_LARGE` | 413 | 证书文件超过 100 KB。 | 上传更小的 `.p12` 或 `.pfx` 文件。 |
| `TOO_MANY_ASSETS` | 413 | 会话已达到上传文件数的上限。 | 开始新会话，或移除不再需要的资源。 |
| `ASSET_MISSING` | 400 | 编辑使用的上传文件不在此会话中，或在作业运行前已被移除。 | 重新上传该文件，然后保存。 |
| `ASSET_NOT_FOUND` | 404 | 你要求检查的已插入 PDF 不在此会话中。 | 用 `POST /session/:id/assets` 重新上传，然后重试。 |

## 文件 {#file-codes}

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | 保存到文件或恢复已删除的文件会超出用户的存储配额。 | 删除文件，或请管理员提供更多空间。 |
| `INVALID_STORED_NAME` | 400 | 服务器拒绝了已存储的文件名。 | 重新上传文件。 |

## 远程来源 {#remote-source-codes}

`/api/v1/remote-sources` 路由用于浏览管理员配置的 Nextcloud、WebDAV 或 S3 存储，并从中拉取文件。超过 `MAX_UPLOAD_SIZE_MB` 的文件会返回状态 413 的 `PAYLOAD_TOO_LARGE`。在没有 `s3_storage` 许可功能的实例上浏览 S3 来源会返回 `ENTERPRISE_REQUIRED`。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | 路径不是来源下的普通相对路径，例如包含 `..`、反斜杠或控制字符，或在应为文件夹的位置指向了文件。分页游标也可能格式不正确。 | 发送从浏览响应中取得的路径，不要修改。 |
| `REMOTE_NOT_FOUND` | 404 | 此实例上未配置该来源，或其中不存在该文件夹或文件。 | 重新列出来源，然后再次浏览到该文件。 |
| `REMOTE_UPSTREAM_ERROR` | 502 | 远程存储拒绝了请求、拒绝了已配置的凭据、重定向到了配置文件夹之外，或返回了服务器无法读取的列表。 | 请重试。若持续失败，由管理员检查服务器环境中的来源 URL 和凭据。 |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | 远程存储未在规定时间内响应。 | 稍等片刻后重试。 |

## 存储 {#storage-codes}

当服务器无法存储上传内容或结果时，工具或上传路由返回 503。`code` 指明存储状况。503 也可能带有 `ENGINE_UNAVAILABLE`，见[功能与 AI 功能包](#feature-codes)。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | 已存储的上传内容和结果已达到 `MAX_WORKSPACE_SIZE_GB`。它们会计入上限，直到在 `FILE_MAX_AGE_HOURS` 之后过期，因此完成作业不会归还空间。 | 删除已存储的文件，或请管理员提高 `MAX_WORKSPACE_SIZE_GB`。将其设为 `0` 可取消上限。 |
| `disk-free-floor` | 503 | 服务器磁盘的可用空间低于下限，因此会在尝试写入之前拒绝新的写入。 | 在服务器的存储卷上释放空间，然后重试。 |
| `storage-full` | 503 | 本地写入失败，因为存储报告空间已满：`ENOSPC` 或 `EDQUOT`。 | 在服务器的存储卷上释放空间，然后重试。 |
| `storage-not-writable` | 503 | 本地写入失败，因为存储为只读，或服务器无权在其中写入：`EROFS`、`EACCES` 或 `EPERM`。 | 请管理员修复卷的挂载或权限，然后重试。 |
| `storage-write-failed` | 503 | 另一次本地写入失败，例如超时或不属于上述任何状况的错误。 | 重试。如果持续失败，管理员会检查存储卷。 |
| `storage-unavailable` | 503 | 无法访问存储服务。本地文件系统返回了 I/O 错误，或 S3 端点没有响应。 | 稍等片刻后重试。如果持续失败，管理员会检查 S3 端点和凭据。 |

## 流水线与批处理 {#pipeline-codes}

流水线和批处理请求会针对每个需要功能包的步骤返回上述功能错误码。已被占用的任务 ID 会返回 `CONFLICT`，状态码为 409。请发送新的任务 ID。

批处理完成后，如果打包时找不到某个已处理的文件，finalize 作业就会失败，并且不会生成 ZIP。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | 打包批处理之前，某个已处理的文件不见了，通常是因为它在批处理仍在运行时被删除。 | 重新运行该批处理。 |

## 设置 {#settings-codes}

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | 该键不是已知的设置。 | 检查键名。 |
| `READONLY_SETTING` | 400 | 该设置无法通过 API 更改。 | 通过环境变量或管理界面更改。 |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | 新值与其他设置冲突。响应体在 `setting` 中指出该设置，并在 `validationErrors` 中列出问题。 | 修正所列出的设置，然后重试。 |
| `SETTING_DECRYPTION_FAILED` | 500 | 已存储的设置无法解密。 | 需要运维人员处理，与 `DECRYPTION_FAILED` 相同。 |

对于设置上的 `VALIDATION_ERROR`，`details` 包含模式问题。

## 企业版 {#enterprise-codes}

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | 该设置或策略需要企业许可证，例如 SSO 强制执行或 MFA 策略。 | 使用已获许可的实例，或将该设置保持关闭。 |
| `ENTERPRISE_REQUIRED` | 403 | 该端点需要此实例未获授权的企业版许可功能。`error` 消息会指出具体功能。 | 在已授权的实例上启用该功能，或改用你的许可涵盖的端点。 |
| `IP_NOT_ALLOWED` | 403 | 请求的 IP 地址不在允许列表中。 | 从允许的网络连接。 |
| `INVALID_CIDR` | 400 | 允许列表中的某个条目不是有效的 CIDR。消息会列出错误的条目。 | 修正这些条目后重新保存。 |
| `SELF_LOCKOUT` | 400 | 保存允许列表会阻止调用者当前的 IP。 | 请先将你当前的 IP 添加到列表中。 |

当用户或团队处于法律保留状态时，GDPR 清除路由会返回普通的 `CONFLICT`，状态码为 409。

## 桌面应用 {#desktop-codes}

只有桌面应用的运行时会返回这些错误码。它只为自己的窗口提供服务，因此除健康检查外，其他任何客户端的请求都会收到其中之一。

| `code` | 状态码 | 含义 | 处理方式 |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | `Host` 请求头不是窗口自身的来源，即应用端口上的 `127.0.0.1` 或 `localhost`。DNS rebinding 页面会收到此错误码。 | 请使用应用的窗口。 |
| `DESKTOP_TOKEN_REQUIRED` | 401 | 请求没有本次启动的会话 Cookie。每次启动都会生成新的令牌，因此之前启动留下的 Cookie 同样会失败。 | 请使用应用的窗口，它会在每次启动时重新登录。 |
| `DESKTOP_TOKEN_INVALID` | 403 | 窗口的登录链接携带的令牌有误或缺失。 | 请重启应用。 |

## 客户端不会收到的错误码 {#internal-codes}

这些错误码存在于服务器源码中，用于日志、遥测或 Fastify 自身的错误。客户端不会在响应体或任务记录中得到它们，因此请勿基于它们编写客户端逻辑。

| `code` | 去向 |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | 由告警评估器上报到错误跟踪。告警 webhook 的认证头无法解密。 |
| `SIEM_DECRYPTION_FAILED` | 由 SIEM 转发上报到错误跟踪。SIEM 认证头无法解密。 |
| `WEBHOOK_DECRYPTION_FAILED` | 上报到错误跟踪。遇到同样故障的请求会以 `DECRYPTION_FAILED` 响应。 |
| `STAGED_DISCARD_FAILED` | 当暂存的上传文件无法删除时，上报到错误跟踪。 |
| `RETENTION_DEADLINE_BACKFILLED` | 由存储 TTL 清理任务在为已完成任务补填缺失的团队保留截止时间时上报到错误跟踪。该任务的文件随后遵循团队的保留策略。 |
| `USERNAME_RACE_EXHAUSTED` | 当 SSO 自动创建在每次重试中都输掉用户名竞争时抛出。登录页会改为显示错误。 |
| `ERR_OUT_OF_RANGE` | 由对象存储读取器针对无效的字节范围抛出。 |
| `ETIMEDOUT` | 设置在 GDPR 导出的超时错误上。导出会失败，可以重新请求。 |
| `FST_REQ_FILE_TOO_LARGE` | Fastify 针对超出限制的上传所使用的错误码。客户端会得到带有 `PAYLOAD_TOO_LARGE` 的 413，或该路由自己的 413 消息。 |
| `TARGET_SIZE_EXCEEDED` | 当目标大小压缩未达到目标时抛出。该错误没有状态码或错误码，因此客户端会得到通用的失败。 |
| `OCR_CACHE_PERMISSIONS` | 当 AI 数据卷使 OCR 运行时缓存可被任意用户写入时，作为运维故障上报到错误跟踪。安装任务会失败，并给出指出存储问题的消息。 |
| `OCR_RUNTIME_UNREACHABLE` | 当服务器始终无法连接到 huggingface.co 下载 OCR 运行时，作为运维故障上报到错误跟踪。安装任务会失败，并给出关于网络访问、`HTTPS_PROXY`、`HF_ENDPOINT` 和离线导入的消息。 |
