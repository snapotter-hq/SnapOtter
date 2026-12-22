---
description: "SnapOtter 的所有环境变量及其默认值。可配置认证、存储、AI 模型、分析等。"
i18n_source_hash: 512c56d91e2d
i18n_provenance: human
i18n_output_hash: 6b67fe9807ed
i18n_hash_version: 2
---

# 配置 {#configuration}

所有配置都通过环境变量完成。每个变量都有合理的默认值，因此无需设置任何变量，SnapOtter 即可开箱即用。

## 环境变量 {#environment-variables}

### 服务器 {#server}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `1349` | 服务器监听的端口。 |
| `HOST` | `0.0.0.0` | 服务器监听的 IP 地址。在桥接网络上（`docker run` 和 Compose 的默认网络），请保持 `0.0.0.0`（或 `::`），否则发布的端口将无法工作。在原生安装或使用主机网络的容器中，`127.0.0.1` 可让 API 不暴露在网络上；如需远程访问，请在前面放置反向代理。[内置模式](#embedded-mode)仅适用于 `0.0.0.0`、`::` 或 `127.0.0.1`，因为它的启动检查会调用 `127.0.0.1`。使用任何其他地址（包括 `::1`）时，容器永远不会被视为已启动，之后发生的崩溃会停止容器，而不是重启服务器。任何不是 IP 地址的值（包括 `localhost`）都会使服务器在启动时停止。 |
| `BASE_PATH` | （空） | 公开的部署路径，例如 `/snapotter`。留空或设为 `/` 时在域名根路径提供服务。在运行时生效，无需重新构建镜像。 |
| `RATE_LIMIT_PER_MIN` | `1000` | 每个 IP 每分钟的最大请求数。设为 0 可禁用速率限制。 |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | 每个 IP 每分钟对 API 密钥管理端点（列出、创建、吊销）的最大请求数。用于工具调用的密钥不受影响。设为 `0` 表示不限制。 |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | 每个 IP 每分钟对 `/api/v1/tools/{section}/{toolId}/batch` 的最大批量请求数。一个批次会携带多个文件，因此有单独的上限。设为 `0` 表示不限制。 |
| `CORS_ORIGIN` | （空） | 以逗号分隔的 CORS 允许来源，留空则仅允许同源。 |
| `LOG_LEVEL` | `info` | 日志详细程度。可选值：`fatal`、`error`、`warn`、`info`、`debug`、`trace`。 |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | 哪些对端可以通过 `X-Forwarded-For` 设置客户端 IP。默认值只信任私有网络中的对端，因此 Docker 网络或局域网上的反向代理会被信任，而公网客户端伪造的请求头不会。仅当你控制的代理位于公网地址之前时，才设置 `true`。 |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | 设为 `off` 可让新实例在关闭“匿名产品分析”的状态下启动，因此从首次启动起就不发送任何数据。它只在尚无人做出选择时填入该设置。一旦该设置已被保存（无论是由管理员还是由此变量保存），更改此变量都不再起作用；管理员仍可在 设置 > 系统 > 隐私 中重新开启分析。 |

### 认证 {#authentication}

下面这些布尔值只接受 `true` 和 `false`，但 `AUTH_ENABLED` 还接受 `optional`, `sso`。其他任何值，例如 `1`、`yes` 或 `on`，都无法通过验证，服务器会在开始监听之前退出。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `AUTH_ENABLED` | `true` | 是否要求登录。设为 `false` 时完全不使用账户运行。访客随后以配置的匿名角色运行，默认是 admin，因此请仅在受信任的网络中使用该默认值。设为 `optional` 时应用无需登录即可使用，同时顶部栏中的登录入口仍允许管理员登录和退出。请搭配受限的 `ANONYMOUS_ROLE`（例如 user），以免匿名访客更改实例设置。  设为 `sso` 可关闭本地密码登录，并把登录页直接交给已配置的 OIDC 或 SAML 提供方；需要将 `OIDC_ENABLED` 或 `SAML_ENABLED` 设为 true，而下方限时的应急访问变量是提供方故障时唯一的返回方式。 |
| `SSO_BREAK_GLASS_UNTIL` | (空) | `AUTH_ENABLED=sso` 的恢复窗口。设为带时区的未来 ISO 8601 时间戳（例如 `2026-12-31T18:00:00Z`），管理员账户即可在该时刻之前通过 `/login?local=1` 使用本地密码登录。非管理员账户仍被阻止。窗口会自行到期，修改需要重启，并会在启动时和每次使用时记录警告，因此不会变成静默的永久绕过。提供方恢复后请留空。 |
| `ANONYMOUS_ROLE` | `admin` | 关闭身份验证时授予合成匿名用户的角色。默认值 `admin` 保留对每个请求的完整访问权限，即原有行为。像 `user` 这样的受限角色可以运行工具，但无法更改实例设置或管理用户。无登录实例是唯一的共享用户，因此共享文件库、已保存的流水线、计划任务、API 密钥、作业历史和作业取消都会被保留。偏好设置仍为共享的一行。需要已保存的流水线、计划任务、API 密钥、作业历史或作业取消的人应启用身份验证。该角色必须存在并保留 `tools:use` 和 `files:own`，否则访客无法运行任何内容。 |
| `DEFAULT_USERNAME` | `admin` | 初始管理员账户的用户名。仅在首次运行时使用。 |
| `DEFAULT_PASSWORD` | `admin` | 初始管理员账户的密码。请在首次登录后修改。 |
| `MAX_USERS` | `0`（无限制） | 已注册用户账户的最大数量。设为 0 表示无限制。 |
| `SESSION_DURATION_HOURS` | `168` | 登录会话的有效期，单位为小时（默认 7 天）。 |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | 设为 `true` 可跳过首次登录时强制修改密码的提示。 |
| `LOGIN_ATTEMPT_LIMIT` | `30` | 每个 IP 每分钟的最大登录请求数。超出后的尝试会收到 `429`，直到这一分钟结束。同一用户名的反复失败通常会先触发 `LOGIN_THROTTLE_MAX_FAILURES`。管理员可以在 设置 > 系统 中覆盖它。设为 `0` 表示不限制。从源码构建则从 10 开始。 |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | 一个用户名在 `LOGIN_THROTTLE_WINDOW_S` 内允许的密码登录失败次数，超过后该用户名的后续尝试会收到 `429`，无论来自哪个 IP。随着最早的失败记录移出窗口，它们会重新被放行。设为 0 可关闭该限制。 |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | 该窗口的长度，单位为秒。必须至少为 1；设为 0 时服务器拒绝启动。 |

### 存储 {#storage}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` 或 `s3`。S3 和 MinIO 需要包含 s3_storage 功能的许可证，以及下面的 `S3_*` 变量。 |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | PostgreSQL 连接字符串，也是处理每个请求所用的连接。在 2.3.0 及更高版本中，同时设置 `DATABASE_MIGRATION_URL` 后，它会成为最小权限的运行时角色，只拥有应用数据表上的 DML 权限，别无其他。Compose 栈将它指向其 `postgres` 服务；保持未设置即可启动容器内的 PostgreSQL；`REDIS_URL` 单独决定 Redis。要通过 unix 套接字连接，请在 `host` 中指明套接字目录，如 `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`，并将该目录挂载到容器中。 |
| `DATABASE_MIGRATION_URL` | （空） | 特权连接，仅在启动期间用于运行迁移并授权给运行时角色，然后在第一个请求之前关闭。留空时，SnapOtter 以单一角色运行，由 `DATABASE_URL` 承担这两项工作。参见[最小权限角色](/zh-CN/guide/database#least-privilege-roles)。 |
| `REDIS_URL` | `redis://localhost:6379` | Redis 连接字符串（用于 BullMQ 作业队列）。Compose 将其指向其 `redis` 服务。对于 unix 套接字，请使用 `unix:///run/redis/redis.sock?db=5`（如果 Redis 需要密码，请添加 `&password=...`），并将套接字挂载到容器中。 |
| `WORKSPACE_PATH` | `./tmp/workspace` | 处理期间用于存放临时文件的目录。会自动清理。镜像将其设置为 `/tmp/workspace`。 |
| `FILES_STORAGE_PATH` | `./data/files` | 用于存放持久用户文件（上传的图片、保存的结果）的目录。镜像将其设置为 `/data/files`。 |
| `MAX_STORAGE_PER_USER_MB` | `5000` | 每个用户在文件库中可保留内容的上限，单位为 MB。超过上限的保存会被拒绝，并提示已用量和上限。为用户设置的配额会覆盖该值。设为 0 表示无限制。 |

### S3 对象存储 {#s3-object-storage}

仅在 `STORAGE_MODE=s3` 时读取。缺少三个必填变量中的任何一个，启动都会失败，并指出你漏掉的变量名。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `S3_BUCKET` | （空） | 存放上传文件和输出的存储桶。必填。 |
| `S3_ACCESS_KEY_ID` | （空） | 访问密钥。必填。在容器中，你也可以通过 `S3_ACCESS_KEY_ID_FILE` 挂载它。 |
| `S3_SECRET_ACCESS_KEY` | （空） | 秘密密钥。必填。遵循相同的文件约定：`S3_SECRET_ACCESS_KEY_FILE`。 |
| `S3_REGION` | `us-east-1` | 存储桶所在区域。 |
| `S3_ENDPOINT` | （空） | MinIO、R2、Backblaze 及其他兼容 S3 的存储的自定义端点。留空表示 AWS。 |
| `S3_FORCE_PATH_STYLE` | `false` | 设为 `true`，适用于 MinIO 以及其他需要 `endpoint/bucket/key` 而不是虚拟主机寻址的服务。 |
| `S3_PREFIX` | （空） | 键前缀，使一个存储桶可以容纳多个实例。 |

### 静态加密 {#encryption-at-rest}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | （空） | 64 个十六进制字符（32 字节）。用于加密存储在数据库中的敏感设置。任何不是 64 个十六进制字符的值都会在启动时被拒绝。 |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | （空） | 你正在更换掉的旧密钥，格式相同。轮换期间请同时设置两者，以便现有行仍能解密，之后再移除这一个。 |

### 内置模式 {#embedded-mode}

在不设置 `DATABASE_URL` 和 `REDIS_URL` 的情况下运行镜像，它会在容器内启动自己的 PostgreSQL 17 和 Redis，绑定到回环地址，所有数据都放在 `/data` 卷上。每项服务各自遵循对应的变量：将 `DATABASE_URL` 指向托管 PostgreSQL 并保持 `REDIS_URL` 未设置，就只让 Redis 留在容器内，反之亦然。这正是持久卷使用 SMB 挂载的平台所需要的形态，例如 Azure Container Apps：PostgreSQL 无法把数据目录放在那里，而 Redis 没有这个限制。启动时会拒绝位于 SMB/CIFS 上的数据目录，并在错误中点名 `DATABASE_URL`。这恢复了用于快速开始、家庭实验室以及从 1.x 升级的单命令 `docker run` 体验。它是一条便利路径，而不是生产部署：生产环境请运行带有独立 PostgreSQL 和 Redis 的 3 容器 Compose 栈。内置模式要求以 root 身份运行容器，与任意 UID 运行时（OpenShift、Kubernetes `runAsNonRoot`）不兼容；在这些环境请使用 Compose。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `EMBEDDED` | `auto` | 启动 URL 未设置的那个容器内数据库：两个都不设置就都启动，只设置一个则另一个服务仍在这里运行。设为 `0` 可禁用它（此时如果没有设置外部的 `DATABASE_URL`/`REDIS_URL`，应用会快速失败，而不是悄悄启动容器内的数据库）。 |
| `REDIS_MAXMEMORY` | `512mb` | 内置 Redis 的内存上限（仅限内置模式）。在 Raspberry Pi 等内存受限的主机上请调低它。 |
| `EMBEDDED_PG_PORT` | `5432` | 内置 PostgreSQL 的回环端口（仅限内置模式）。仅当容器共享的网络中 5432 已被占用时才需要更改，例如 `--network host`。它必须不同于 `EMBEDDED_REDIS_PORT` 且大于 1023，因为 PostgreSQL 以非特权用户身份运行，无法在主机网络上绑定特权端口。 |
| `EMBEDDED_REDIS_PORT` | `6379` | 同上，针对内置 Redis，它同样以非特权用户身份运行。 |
| `EMBEDDED_DB_PASSWORDS` | （空） | 设为 `1` 可在下次启动时为内置 PostgreSQL 角色和 Redis 生成随机密码，保存在 `/data/.embedded-db-secrets` 中。此后通过 TCP 登录就需要这些密码。在由 2.3.0 或更高版本首次创建的卷上，PostgreSQL 超级用户完全无法通过 TCP 登录；在较旧的卷上，数据库所有者就是超级用户，保护它的正是其密码。只要有其他程序共享容器的网络（例如使用 `--network host` 时），就请使用它。对该卷而言它会一直保持开启：即使你取消设置此变量，每次启动仍会使用这些密码；删除 `/data/.embedded-db-secrets` 只会让你得到新密码，或者在变量未设置时导致启动失败。如果容器因其中某个文件损坏而无法启动，请用 `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` 删除该文件，然后重新启动容器；下次启动会生成一个新文件。此变量接受 `1`、`0` 或空值，任何其他值都会使启动停止。 |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | 启动时等待内置 Redis 响应 `PING` 的秒数，超时后放弃。超时时容器会停止并记录原因，而不是挂起。取值为 1 到 999999 的整数秒；没有无限制值，因为无限等待正是这个上限要防止的故障。仅当慢速主机触发超时时才需要调高。 |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | 同上，针对内置 PostgreSQL。计时从首次启动的 `initdb` 完成之后开始，因此涵盖的是服务器启动和崩溃恢复，而不是最初的数据库创建。 |

从 1.x 升级：将旧的 `snapotter.db` 放在卷中的 `/data/snapotter.db` 位置，内置模式会在首次启动时把它导入内置 PostgreSQL。导入只运行一次；之后的启动会跳过它。

遥测说明：内置模式与其他配置一样继承镜像的分析默认值。发布的镜像默认开启分析；要将其禁用，可以使用 `--build-arg SNAPOTTER_ANALYTICS=off` 构建、在首次启动前设置 `SNAPOTTER_ANALYTICS_DEFAULT=off`，或使用应用内的管理员退出选项。

### 处理限制 {#processing-limits}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0`（无限制） | 每次上传的最大文件大小，单位为 MB。设为 0 表示无限制。发布的镜像默认为 `0`；从源码构建则从 100 开始。 |
| `MAX_BATCH_SIZE` | `0`（无限制） | 单个批处理请求中的最大文件数。设为 0 表示无限制。发布的镜像默认为 `0`；从源码构建则从 100 开始。 |
| `MAX_URLS_PER_REQUEST` | `50` | 单次 URL 导入请求（`/api/v1/fetch-urls`）可获取的最大 URL 数量。超过上限的请求会收到指明上限的 `400`。设为 0 表示无限制。 |
| `AUDIT_LOG_MAX_LIMIT` | `100` | `GET /api/v1/audit-log` 接受的最大页面大小。超过该值的请求会收到注明上限的 `400`。要批量导出可调高此值，或设为 0 表示不限制。 |
| `CONCURRENT_JOBS` | `0`（自动） | 并行运行的批处理作业数。设为 0 则根据可用 CPU 核心数自动检测。 |
| `MAX_MEGAPIXELS` | `0`（应用不设限制） | 允许的最大图像分辨率，单位为百万像素。设为 0 可移除 SnapOtter 自身的限制。图像解码器仍会拒绝约 268 MP（16383 x 16383 像素）以上的任何图像，因此大于 268 的值不会带来额外效果。 |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | 图像 OCR 接受的最大图像尺寸（像素）。更大的上传会在任务排队前收到 `400`，错误信息会说明上限和图像尺寸。设为 0 可移除 OCR 专用上限；图像解码器仍会拒绝约 268 MP 以上的任何图像。 |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Object Eraser 进行修复时接受的最大图像或蒙版尺寸（像素）。更大的上传会在任务排队前收到带 `IMAGE_TOO_LARGE` 的 `400`，排队中超过上限的任务会被 worker 拒绝。设为 0 可移除修复专用上限；图像解码器仍会拒绝约 268 MP 以上的任何图像。 |
| `MAX_OCR_PDF_PAGES` | `50` | PDF OCR 请求最多可选择的页数。超出此限制的选择会收到标明限制的 `400`。设为 0 可取消页数限制；输出字节上限和作业期限仍然适用。 |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Most pages the PDF editor opens or saves. A larger document gets a `413`. Set to 0 for no page limit. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Most edit objects (text boxes, annotations, redactions and so on) one PDF editor save may carry. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Largest file, in MB, you can add to a PDF editor session: an image, a PDF to insert, or an attachment. Certificates for signing are always capped at 100 KB. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Largest edit document, in MB, one PDF editor save may send. A larger one gets a `413`. At least 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Most PDF editor sessions one user can hold open at once. Opening another gets a `429` until one is closed or expires. With auth off, the cap applies to everyone together. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Most files (images, PDFs, attachments, certificates) one PDF editor session can hold. Set to 0 for no limit. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | How long an idle PDF editor session keeps its uploaded copy and added files. Each action in the editor extends it. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Colon-separated directories the PDF editor searches for its Noto fonts. A font that isn't installed falls back to the closest standard font and the editor warns about it. |
| `MAX_CPU_UPSCALE_MP` | `4` | 在没有 GPU 的主机上，AI 放大接受的最大输入，单位为百万像素。放大后的输出也被限制在该值的 16 倍以内（默认 64 MP），因此较高的放大倍数会进一步降低输入上限。更大的图像会先缩小到合适尺寸再放大；如果缩小后结果不会比原图更大，则该请求会被拒绝。Lanczos 会跳过输入上限，但不会跳过输出上限。设为 0 表示不设上限，这需要大量内存：RealESRGAN 内部始终会构建一个 4x 缓冲区。 |
| `MAX_WORKSPACE_SIZE_GB` | `0`（无限制） | 工作区中上传文件和已存储结果的总大小上限，单位为 GB。超过后，上传和工具请求会收到 503，直到文件在 `FILE_MAX_AGE_HOURS` 之后过期。设为 0 表示无限制；当磁盘可用空间不足 0.5 GB 时，本地存储仍会以 503 拒绝写入。发布的镜像默认为 `0`；从源码构建则从 10 开始。 |
| `MAX_WORKER_THREADS` | `0`（自动） | 图像处理的最大工作线程数。设为 0 则根据可用 CPU 核心数自动检测。 |
| `PROCESSING_TIMEOUT_S` | `0`（无限制） | 对运行 AI 工具的 Python sidecar 的每次调用的超时时间，单位为秒。设为 0 表示不设超时。它不限制图像、PDF 或媒体作业；这些由 `JOB_TIMEOUT_FAST_S` 和 `JOB_TIMEOUT_LONG_S` 负责。 |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Python AI sidecar 和精确 OCR 运行时空闲多少秒后退出并释放内存（预热后分别约 1.3 GB 和 0.7 GB）。文档工具的 Python 进程使用相同的窗口。它们各自会在下一个请求到来时重新启动，因此空闲退出后的第一次调用需要承担几秒钟的库启动开销。设为 0 可让它们保持运行。默认值与 `AI_SESSION_IDLE_TIMEOUT` 一致，因此已加载的模型不会早于该设置规定的时间被释放。如果你调高 `AI_SESSION_IDLE_TIMEOUT`，请将此值也调高到相同数值。 |
| `AI_SESSION_IDLE_TIMEOUT` | `0`（自动） | 已加载的 AI 模型在最后一次使用后保留在 sidecar 缓存中的秒数。自动值为 600。由 Python sidecar 读取，该 sidecar 在 `AI_SIDECAR_IDLE_TIMEOUT` 之后退出时也会丢弃所有缓存的模型。 |
| `AI_SESSION_CACHE_BYTES` | `0`（自动） | 已缓存 AI 模型的内存预算，单位为字节。自动值为 GPU 内存的 40%，在仅有 CPU 的主机上则完全不缓存。在 CPU 主机上设置它可将模型缓存在内存中；在 GPU 主机上设为 1 可关闭缓存。由 Python sidecar 读取。 |
| `MAX_AI_JOBS_PER_USER` | `5` | 一个用户可同时排队或运行的单文件 AI 作业数。超出的请求会收到 `429`，直到有一个作业完成。AI 池一次只运行一个作业，因此该限制可避免单个用户独占它。批量和流水线中的 AI 运行不计入。设为 0 表示无限制。 |
| `JOB_TIMEOUT_FAST_S` | `120` | 快速作业池（图像和文档工具）中单个作业的截止时间，单位为秒。运行时间更长的作业会因超时错误而失败。设为 0 表示不设限制。 |
| `JOB_TIMEOUT_LONG_S` | `7200` | 长时作业池（AI 和媒体工具，以及任何标记为长时间运行的工具）中单个作业的截止时间，单位为秒。设为 0 表示不设限制。均衡和最佳 PDF OCR 会按页数自行延长截止时间（每页 2 分钟和 5 分钟），最长 6 小时，因此大型 PDF 无需调高此值。 |
| `SYNC_WAIT_MS` | `8000` | 工具请求等待其作业的时长，单位为毫秒；超过该时长后，API 停止等待并返回 `202` 和一个可通过 SSE 跟踪的作业 ID。这不会停止作业。设为 0 则无论作业耗时多久都一直等待。 |
| `MAX_PIPELINE_STEPS` | `20` | 管道中的最大步骤数。设为 0 表示不设限制。 |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | 流水线步骤可请求的最大输出，以宽乘高的像素数表示（默认为 8192 x 8192）。设置要求超出该值的步骤会在流水线运行前被拒绝。设为 0 表示不设上限。 |
| `MAX_CANVAS_PIXELS` | `0`（无限制） | 输出图像的最大画布尺寸，单位为像素。设为 0 表示不设限制。 |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Resize 工具可输出的最大尺寸，以宽乘高的像素数表示（默认为 8192 x 8192）。更大的输出会收到标明上限的 `400`。设为 0 表示不限制像素数；单边 16383 的上限仍然生效，所以 0 最多只能到约 268 MP。运行流水线时还会检查 `MAX_PIPELINE_STEP_PIXELS`，因此当某个步骤要求更大尺寸时，请同时提高两者。 |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | 内容感知缩放作为输入或输出接受的最大宽度乘以高度（像素，默认 25 MP）。更大的输入或目标会收到一个 `400`，其中写明配置的上限。接缝裁剪比普通缩放昂贵得多，因此该值低于 `MAX_RESIZE_OUTPUT_PIXELS`。设为 0 表示不限制像素；每边 16383 的上限和 2 倍放大上限仍然适用。 |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | 每源兆像素为内容感知缩放的超时增加的秒数，最低 120 秒。超时消息会写明图像的兆像素、得到的预算以及此设置。设为 0 表示不限制每张图像的超时；长任务截止时间（`JOB_TIMEOUT_LONG_S`）仍然适用。 |
| `MAX_SVG_SIZE_MB` | `50` | 清理之前接受的最大 SVG，单位为 MB。`0` 在这里的行为与周围各行不同。它会完全移除解析前的大小上限，而不是将其调高，所以请保持设置此项。 |
| `MAX_LOGO_SIZE_KB` | `2048` | Watermark Image 接受的最大水印图片大小，单位为 KB。更大的文件会收到 `400`，其中说明文件大小和限制。设为 0 表示不限制。 |
| `MAX_SPLIT_GRID` | `100` | Image Split 在每个轴上接受的最大列数或行数。更大的网格会收到 `400`，其中说明限制。无论此值如何，单个请求仍限制为 400 个图块。设为 0 表示不限制轴数。 |
| `MAX_PDF_PAGES` | `0`（无限制） | PDF 转图片时的最大 PDF 页数。设为 0 表示无限制。 |
| `MAX_VIDEO_DURATION_S` | `0`（无限制） | 视频工具接受的最长视频，单位为秒。更长的文件会在处理前被拒绝，错误信息中会包含时长和上限。设为 0 表示无限制。 |
| `MAX_AUDIO_DURATION_S` | `0`（无限制） | 同上，针对音频工具。 |
| `STEM_MAX_DURATION_S` | `1200` | 分轨分离接受的最长曲目时长，单位为秒（默认 20 分钟）。Demucs 会在内存中多次保存整首曲目，因此内存占用随时长增长。更长的曲目会收到注明该限制的 `400`。设为 0 表示不限制，请确保容器有足够的内存。 |
| `MAX_VIDEO_BITRATE_KBPS` | `0`（无限制） | 视频工具接受的最高总比特率，单位为千比特每秒。设为 0 表示无限制。 |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | 倒放视频接受的最长片段，单位为秒。倒放滤镜会在写出帧之前缓冲整个片段，因此较长的上传占用的内存远超其文件大小。更长的片段会收到 `400`，其中包含片段时长和所配置的上限。设为 0 表示不设倒放专用上限；`MAX_VIDEO_DURATION_S` 和任务期限仍然生效。 |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | 视频放大接受的最长片段，单位为秒。每一帧都要经过 AI 放大器，因此成本随片段时长增长。更长的片段会收到 `400`，其中包含片段时长和上限。设为 0 表示不设上限；`MAX_VIDEO_DURATION_S` 和任务期限仍然生效。 |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | 视频放大在单个片段中接受的最大帧数，按解码后计算。任务运行期间，这些帧会以 PNG 文件的形式保存在磁盘上。设为 0 表示不设上限。 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 视频放大输出的最大帧尺寸，按宽乘高计算（默认值约为 4K）。超出该值的放大倍数会收到 `400`。设为 0 表示不设上限。 |
| `PREVIEW_TIMEOUT_S` | `300` | 为视频或音频文件编码一个浏览器内预览片段的时间上限，单位为秒。文档预览改用 `LIBREOFFICE_TIMEOUT_S`。设为 0 表示不设上限。 |
| `LIBREOFFICE_TIMEOUT_S` | `120` | 一次 LibreOffice 转换（Word、Excel 和 PowerPoint 转 PDF、文档转换器以及文档预览）的时间上限，单位为秒。设为 `0` 表示不设上限。 |
| `GS_TIMEOUT_S` | `120` | Grayscale PDF、PDF/A Convert 和 Compress PDF 转换 PDF 时一次 Ghostscript 处理的时间上限，单位为秒。设为 `0` 表示不设上限。任务的时间上限同样适用（Grayscale PDF 和 PDF/A Convert 为 `JOB_TIMEOUT_FAST_S`）。 |
| `GIF_BG_MAX_FRAMES` | `150` | 移除 GIF 背景在一个动画中接受的最大帧数。更长的动画会收到 `400`，其中包含帧数。设为 0 表示不限制帧数；另有独立的像素预算仍然适用。 |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0`（关闭） | 以下每个辅助进程的地址空间上限，单位为 MB：媒体和文档引擎中的 ffmpeg、ffprobe、Ghostscript、qpdf、LibreOffice、pandoc 和 pdfcpu，以及图像处理中的 exiftool、HEIF、JPEG XL 和 JPEG 2000 的解码器和编码器、RAW 解码器和 ffmpeg 回退解码器。ImageMagick 不受限制，因为它有自己的内存限制，AI sidecar 同样不受限制。超出上限的进程会被终止，而不是把整个容器推向内存不足（OOM）终止器。它限制的是虚拟内存而不是常驻内存，所以请设置得远高于进程的实际用量。JPEG XL 编码器需要的最多：一张 24 MP 的图像需要约 1.8 GB，在 1 GB 时失败，而且增加线程或 CPU 对此影响不大。设置该上限期间，HEIF 编码器被限制为两个工作线程，这会让 24 MP 的编码降到约 0.8 GB，代价是编码更慢。请从 `2048` 开始，只有在测试过你最大的文件之后才调低它。设为 0 可关闭该限制，转而依靠容器内存上限。 |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | 工具请求可携带的 `settings` 字段的最大大小，单位为 KB，按 UTF-8 字节计算。超过限制的请求会收到 `400`。设为 0 表示不设限制。实际的工具设置远小于 64 KB，因此仅当客户端发送异常大的设置时才需要调高此值。 |
| `MAX_SUBTITLE_SIZE_MB` | `1` | 烧录字幕和嵌入字幕接受的最大字幕文件（`.srt`、`.vtt`、`.ass`），单位为 MB。更大的文件会收到 `400`，其中包含文件大小和上限。设为 0 表示不设上限。一部长片的字幕文件通常远小于 1 MB。 |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | 转换 YAML / JSON 和 XML to CSV 接受的最大输入，单位为 MB。更大的文件会收到 `400`，其中包含配置的上限。设为 0 表示不设转换专用上限；共享上传上限（`MAX_UPLOAD_SIZE_MB`）仍然适用。 |
| `MAX_CHART_DATA_POINTS` | `100` | Chart Maker 从单个 CSV 或 JSON 输入中绘制的最大数据点数。更大的输入会收到 `400`，其中包含配置的上限。设为 0 表示不设上限；SVG 会随数据点数量增大，因此只提高到服务器能够渲染的程度。 |
| `MAX_METADATA_TAG_LENGTH` | `10000` | 编辑元数据写入单个标签（艺术家、描述、关键词等）的最长值，单位为字符。更长的值会收到 `400`，其中包含标签和上限。设为 0 表示不设上限。如果你存储较长的说明或描述，请调高它。标签值还必须能放入 `MAX_SETTINGS_PAYLOAD_KB` 和操作系统的单个参数上限（Linux 上为 128 KB）。 |

### AI 工具 {#ai-tools}

这些变量由 Python sidecar 读取。请在容器环境中设置（已发布的 Compose 文件则写入 `.env`），然后重启。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SNAPOTTER_GPU` | （空） | 设为 `0`、`false` 或 `no` 时，即使存在 GPU，所有 AI 工具也都在 CPU 上运行。设为其他任何值或留空，则 SnapOtter 会使用它检测到的 GPU。当小显存 GPU 在作业中途耗尽显存，或驱动问题导致 GPU 运行失败时，可使用此变量。它对原生安装和 LXC 安装更可能有影响，这两种安装现在会在 pip 的 cuDNN wheel 存在时使用 GPU。CPU 运行较慢，`MAX_CPU_UPSCALE_MP` 适用于放大。 |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | 存放 Stable Diffusion 1.5 修复模型（diffusers 布局）的文件夹，擦除对象在高质量模式下会用到它。`inpaint-hq` 功能包会把模型放在这里，所以只有当你把模型存放在别处时才需要修改。`MODELS_PATH` 由 SnapOtter 设为数据目录下的 `ai/models`。 |
| `SD15_INPAINT_STEPS` | `28` | 每次擦除的去噪步数。步数越多，可能增加越多细节，耗时也按比例增加。 |
| `SD15_INPAINT_STRENGTH` | `0.95` | 模型可以在多大程度上重绘被遮罩的区域，范围 0 到 1。较低的值会保留更多原始像素（该区域先根据周围内容填充，再轻度细化）。较高的值让模型更自由地重绘，而 `1` 会忽略周围内容并从噪声开始绘制，更可能凭空生成新物体。 |
| `SD15_INPAINT_GUIDANCE` | `7.0` | 模型遵循提示词的强度。值越高，越按字面遵循提示词；过高的值可能显得生硬。 |
| `SD15_INPAINT_PROMPT` | （空） | 描述要在被擦除区域绘制什么内容的文本。擦除时留空效果最好，因为模型会延续周围的内容。 |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | 描述要避免出现在被擦除区域的内容的文本。默认值会避免在空缺处绘制新物体。 |
| `SD15_INPAINT_SEED` | `0` | 随机种子。固定种子可使同一图像和遮罩每次都以相同方式擦除。更改它可获得不同的结果。 |
| `AI_PRELOAD_BUNDLES` | (空) | 在启动时安装这些 AI 功能包，无需管理员登录。设为 `all`，或用逗号分隔的 id 列表，取值来自[功能包表](/zh-CN/api/ai#feature-bundles)。未知 id 会中止启动，已安装的功能包在下次启动时跳过。若要在运行中的服务器上一次性安装，请在容器内运行 `snapotter-features preload --bundles all`。 |

### 远程 AI 工作节点 {#remote-ai-worker}

小型服务器（例如 NAS 或迷你主机）可以把 AI 推理交给另一台带 GPU 的机器。那台机器以 AI 工作节点身份运行 SnapOtter 镜像：它通过 HTTP 提供 AI 工具，并在请求之间把已加载的模型保留在内存中。它不运行 Web 界面、Postgres 或 Redis。文件只在任务执行期间离开你的 SnapOtter 服务器，并会在结果返回之前从工作节点上删除。文档工具始终在 SnapOtter 服务器本身上运行。如果工作节点上装有适用于相同 SnapOtter 版本的高精度 OCR 运行时，高精度 OCR 也会在工作节点上运行。

在向工作节点发送任务的 SnapOtter 服务器上设置：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `AI_REMOTE_URL` | (空) | AI 工作节点的地址，例如 `http://gpu-box.lan:13590`。留空则所有 AI 工具都在本服务器上运行。只接受不含凭据、查询字符串或片段的 http 和 https URL。已在工作节点上安装功能包的 AI 工具在这里也显示为已安装，因此无需再在本服务器上安装这些功能包。 |
| `AI_REMOTE_TOKEN` | (空) | 每次请求都会发送给工作节点的共享密钥。当 `AI_REMOTE_URL` 指向回环地址以外的地址时必须设置。请使用与工作节点相同的值，例如用 `openssl rand -hex 32` 生成。也可以通过 `AI_REMOTE_TOKEN_FILE` 提供，用于 Docker 和 Kubernetes secret。 |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | 等待工作节点接受连接的时长（毫秒），超时后该任务不再使用工作节点。默认值为通过 Wake-on-LAN 从睡眠中唤醒的工作节点留出了足够时间。 |
| `AI_REMOTE_FALLBACK` | `local` | 工作节点未及时响应时的处理方式。`local` 会在本服务器已安装对应功能包时，在本地运行任务。`none` 会让任务以 503 错误失败。无论哪种设置，功能包只安装在工作节点上的任务都会在工作节点不可达期间失败。 |

在工作节点上设置：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SNAPOTTER_ROLE` | (空) | 设为 `ai-worker` 时，容器以 AI 工作节点而不是 SnapOtter 应用的身份启动。工作节点会跳过数据库初始化，但仍会应用 `PUID` 和 `PGID`，准备好 AI 环境后再启动工作节点服务。设为其他任何值都会让容器报错并停止。 |
| `AI_REMOTE_TOKEN` | (空) | 与 SnapOtter 服务器相同的共享密钥。由于工作节点监听所有网络接口，缺少它时会拒绝启动。 |
| `AI_REMOTE_PORT` | `13590` | 工作节点监听的端口。 |
| `AI_REMOTE_HOST` | `0.0.0.0` | 工作节点在容器内监听的地址。设为 `127.0.0.1` 时只接受同一台机器的连接，此时也不再要求令牌。 |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | 工作节点接受的最大请求大小（字节），包括输入文件。更大的请求会收到 413 错误。 |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | 允许在 worker 上正在运行的请求之后等待的 Accurate OCR 请求数。超过此数时，worker 会在暂存上传前返回 `503`，并且当 `AI_REMOTE_FALLBACK` 允许时，服务器会回退到自己的运行时。设为 0 表示不限制队列。 |
| `AI_PRELOAD_BUNDLES` | (空) | 在工作节点开始接受请求之前安装这些 AI 功能包，无需数据库或管理员登录。设为 `all`，或从[功能包表](/zh-CN/api/ai#feature-bundles)中选取 ID，以逗号分隔。已安装的功能包会被跳过。工作节点会跳过 `ocr`，因为高精度 OCR 运行时有自己的安装程序，此设置不会运行它。 |

要在带 NVIDIA GPU 的机器上启动工作节点，请从你所运行的版本中下载 `docker/docker-compose-ai-worker.yml`，在它旁边的 `.env` 文件中写入 `AI_REMOTE_TOKEN` 和 `AI_PRELOAD_BUNDLES`，然后用 `docker compose -f docker-compose-ai-worker.yml up -d` 启动。接着在 SnapOtter 服务器上设置 `AI_REMOTE_URL` 和相同的 `AI_REMOTE_TOKEN`，并重启服务器。工作节点无需令牌即可响应 `GET /livez`，其健康检查就使用这个接口。

**工作节点上的高精度 OCR。** 工作节点的 `AI_PRELOAD_BUNDLES` 会跳过 `ocr`，因为高精度包有自己的签名安装程序。请在停止工作节点后，用与工作节点相同版本的 SnapOtter 镜像，针对工作节点的数据卷安装一次：

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

一次性容器在安装程序运行期间运行带内置数据库的普通应用，包会留在共享数据卷中。安装完成后重新启动工作节点；`/v1/capabilities` 随后会报告 `ocrRuntime.available: true`。该运行时与 SnapOtter 版本绑定，因此升级工作节点后请重复此步骤。

工作节点使用未加密的 HTTP 通信。请把它放在可信网络或 VPN 中，或在它前面放置支持 TLS 的反向代理，切勿将其端口暴露到互联网。

**Wake-on-LAN.** 在任务间隙进入睡眠的工作节点可以被第一个请求唤醒。请在工作节点的固件和操作系统中启用 Wake-on-LAN，并让路由器或一个小工具在有发往工作节点地址的流量时发送魔术包。SnapOtter 最多等待 `AI_REMOTE_CONNECT_TIMEOUT_MS` 让工作节点响应。如果你的机器唤醒需要更久，请调大该值；如果希望在工作节点睡眠或关机时任务仍能运行，请将 `AI_REMOTE_FALLBACK` 保持为 `local`。

### 引擎 {#engines}

SnapOtter 会在容器内的 `$PATH` 上查找每个处理用的二进制文件，所以除非你挂载了自己的构建，否则这些变量保持为空。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `FFMPEG_PATH` | （空） | 视频和音频工具所用的 `ffmpeg` 二进制文件的路径。 |
| `FFPROBE_PATH` | （空） | `ffprobe` 的路径，用于在处理之前读取媒体文件。请将它指向与 `FFMPEG_PATH` 相同的构建。 |
| `QPDF_PATH` | （空） | `qpdf` 的路径，供 PDF 工具使用，并用于检查上传的 PDF。 |
| `SOFFICE_PATH` | （空） | LibreOffice 的 `soffice` 的路径，用于办公文档转换。 |
| `PDFCPU_PATH` | （空） | `pdfcpu` 的路径，部分 PDF 工具会用到。 |
| `GS_PATH` | （空） | Ghostscript 的 `gs` 的路径，供 PDF 工具和 PDF OCR 使用。 |
| `PANDOC_PATH` | （空） | `pandoc` 的路径，用于文档转换。 |
| `TESSERACT_PATH` | （空） | `tesseract` 的路径，供 OCR 工具和 PDF OCR 使用。 |
| `CAIRE_PATH` | （空） | `caire` 的路径，用于内容感知缩放。 |
| `SNAPOTTER_FONT_FILE` | （空） | 绘制到视频上的文字所用的字体文件（烧录字幕、视频水印）。留空则使用镜像找到的第一个字体。 |
| `SNAPOTTER_FONT_FAMILY` | （空） | `SNAPOTTER_FONT_FILE` 的字体族名称。留空表示 `Sans`。 |
| `SNAPOTTER_HW_ACCEL` | （空） | 硬件视频编码器系列，`nvenc` 或 `vaapi`。留空则使用软件编码。 |

`SNAPOTTER_HW_ACCEL` 需要带有该编码器系列的 ffmpeg 构建，而镜像中的 ffmpeg 两者都没有。使用镜像自带的二进制文件时，该设置会回退到软件编码，并在启动日志中说明。要使用它，请挂载你自己的 ffmpeg 构建，让 `FFMPEG_PATH` 和 `FFPROBE_PATH` 指向它，并为容器提供 GPU 设备。对于 `nvenc`，还要设置 `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`：镜像只请求 `compute,utility`，如果没有 `video`，NVIDIA 运行时就不会挂载编码库，因此编码器虽然被列出，但每次编码都会失败。不存在或不可执行的路径覆盖项也会在启动日志中点名，在你修正路径或取消设置之前，每个需要该二进制文件的作业都会失败。

发布的 Compose 文件会从 `.env` 传入所有这些变量，所以在那里设置就足够了。

### 清理 {#cleanup}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | 未保存的处理结果（原始上传文件和工具输出）在被自动删除之前保留多长时间。你明确保存到文件库的文件不受影响，会一直保留到你删除为止。 |
| `CLEANUP_INTERVAL_MINUTES` | `60` | 清理作业的运行频率。 |
| `JOBS_RETENTION_DAYS` | `30` | 已完成的作业记录（完成、失败或取消）在每 6 小时运行一次的保留清理将其删除之前保留的天数。管理员可以在 设置 > 系统 中覆盖它。处于法律保留状态的用户和团队会保留其记录。设为 0 可永久保留。 |
| `AUDIT_RETENTION_DAYS` | `0`（永久） | 审计日志条目的保留天数。覆盖和法律保留规则相同。开启防篡改审计日志时不会删除任何内容。设为 0 可永久保留。 |

### 企业许可证 {#enterprise-license}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | （空） | 用于解锁企业功能（如 SAML、SCIM 和 S3 存储）的许可证密钥。在启动时读取，因此更改后请重启。无效或已过期的密钥会记录一条警告，服务器将在没有这些功能的情况下运行。在容器中，你也可以改为通过 `SNAPOTTER_LICENSE_KEY_FILE` 挂载它（参见 [Docker secrets](/zh-CN/guide/security#docker-secrets)）。 |

### 外观 {#appearance}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DEFAULT_THEME` | `light` | 新会话的默认主题。`light`、`dark` 或 `system`。 |
| `DEFAULT_LOCALE` | `en` | 默认界面语言。 |
| `DEFAULT_TOOL_VIEW` | `sidebar` | 默认工具布局。`sidebar` 或 `fullscreen`。 |
| `DISABLED_TOOLS` | （空） | 首次启动时要隐藏的工具 ID 列表，用逗号分隔，例如 `resize,crop,convert`。仅在首次启动时设置“设置 > 工具”的值，因此管理员之后的更改优先；留空则不隐藏任何工具。未知 ID 会被忽略并在启动时发出警告。禁用基础工具也会禁用其转换和压缩预设。 |
| `DISABLE_AI_TOOLS` | `false` | 设为 `true` 可从网格和搜索中隐藏所有 AI 工具，拒绝其 API 路由，并在流水线和批处理运行中跳过它们。启动时读取，因此更改后请重启。开启期间，“设置 > AI 功能”不再提供安装，管理员无法从“设置 > 工具”中覆盖。 |

### Docker 权限 {#docker-permissions}

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PUID` | `999` | 以此 UID 运行容器进程。为绑定挂载设置得与宿主机用户一致（`id -u`）。需要可写的根文件系统；参见[安全指南](/zh-CN/guide/security#why-read-only-is-not-set)。 如果无法应用该 ID，容器会报错并停止，而不是以 999 启动。 |
| `PGID` | `999` | 以此 GID 运行容器进程。为绑定挂载设置得与宿主机组一致（`id -g`）。需要可写的根文件系统；参见[安全指南](/zh-CN/guide/security#why-read-only-is-not-set)。 如果无法应用该 ID，容器会报错并停止，而不是以 999 启动。 |

## Docker 示例 {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## 卷 {#volumes}

Docker Compose 栈使用四个卷：

- `/data`（app） - AI 模型、Python venv 和用户文件。挂载它可以在重启后保留上传的文件和已安装的 AI 组件包。
- `/tmp/workspace`（app） - 用于存放正在处理的文件的临时存储。它可以是临时性的，但挂载它可以避免填满容器的可写层。
- `SnapOtter-pgdata`（postgres） - PostgreSQL 数据目录。它保存所有关系型数据（用户、设置、管道、作业、审计日志）。可通过 `pg_dump` 或卷快照备份。
- `SnapOtter-redisdata`（redis） - 用于持久化作业队列的 Redis 仅追加文件。
