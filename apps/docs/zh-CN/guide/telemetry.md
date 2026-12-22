---
description: "SnapOtter 收集哪些匿名使用数据、何时发送、桌面端首次设置的选择如何工作，以及管理员如何关闭整个实例的产品分析。"
i18n_source_hash: c4234a7a9ccd
i18n_provenance: human
i18n_output_hash: 30fbf99e3ff1
i18n_hash_version: 2
---

# SnapOtter 收集的内容 {#what-snapotter-collects}

Anonymous Product Analytics 在每个实例上默认开启。服务器安装首次运行时不会弹出提示：管理员可以在 Settings > System > Privacy 中为整个实例关闭它，关闭后会停止发往 PostHog 和 Sentry 的所有分析流量和崩溃报告。桌面应用会在首次设置时询问，并显示一个预先勾选的 **分享匿名使用情况和崩溃报告** 复选框。在开始设置前保留或取消勾选；取消勾选会让运行时以 `SNAPOTTER_ANALYTICS_DEFAULT=off` 启动，因此分析从关闭状态开始，直到你在设置中重新开启之前，不会向 PostHog 或 Sentry 发送任何内容。

开启分析后，SnapOtter 会向 PostHog 发送运行了哪些工具和流水线、耗时多久、是否成功、错误代码和文件数量，以及实例的匿名 ID、版本、CPU 架构、操作系统、安装类型和是否有 GPU。崩溃报告会发送到 Sentry，其中的文件名、路径、电子邮件和引号内的值都已被去除。它绝不会发送您的文件、文件名或路径、文件内容、OCR 输出或提取的文本、图像元数据，也不会发送您的账户身份。PostHog 和 Sentry 是分析和崩溃报告仅有的两个目的地，关闭分析后服务器不会向任何一方发送内容。分析之外的请求另行处理：下文说明的桌面更新检查、您选择下载的运行时和更新、从 Hugging Face 下载的可选 AI 模型和功能包，以及事件列表中介绍的 SnapOtter 公共网站。 每个服务器和浏览器事件还会携带应用版本、部署模式和实例的匿名 ID。

## 我们发送的事件(启用时) {#events-we-send-when-enabled}

- instance_started：每次启动时一次，包含应用版本、CPU 架构、操作系统、部署模式（`deploy_mode`: `embedded`、`external`、`native` 或 `desktop`）以及是否有 GPU。桌面端还会发送应用外壳报告的宿主机信息：宿主机操作系统（`host_os`）、宿主机 CPU 架构（`host_arch`，应用外壳报告的宿主机 CPU，使模拟运行的运行时也能体现出来）、安装格式（`install_format`：`exe-nsis`、`dmg`、`appimage`、`deb`）、运行时后端（`runtime_backend`：`wsl2`、`vz-vfkit` 或 `bwrap`）、以整数 GB 计的 RAM（`host_ram_gb`）和 CPU 数量（`host_cpus`），以及作为区间下限的可用磁盘空间（`host_free_disk_gb`）（0、10、25、50、100、250、500、1000 或 2000 GB）。
- auth_login 和 auth_login_failed：使用密码或 OIDC 登录成功还是失败，密码失败时还附带固定的失败原因（绝不会包含用户名或电子邮件）。
- tool_used：工具 id、状态、耗时、类别、是否为 AI 工具，失败时的错误代码，以及单独报告某一阶段的工具的步骤名称（Passport Photo 的分析步骤）。
- pipeline_executed：步骤数、工具 id、批处理标志、文件数、耗时、状态。
- ai_bundle_action：功能包 id、操作（`install_started`、`installed`、`install_failed`、`uninstalled`、`reset_environment`、`imported`）、耗时，安装失败时还包括来自固定列表的失败类别（`oom`、`network`、`disk`、`checksum`、`cpu_unsupported`、`timeout`、`other`）。安装程序输出、路径和错误消息绝不会发送。
- 桌面设置：当设置或启动尝试开始、到达就绪状态或失败时发送 `desktop_setup_started`、`desktop_setup_completed` 和 `desktop_setup_failed`。它们携带触发方式（`setup`、`upgrade`、`launch`、`retry`、`wake`）、耗时、失败阶段（`failed_stage`：`prereq`、`download`、`verify_sig`、`extract`、`vm_boot`、`health_timeout`、`disk_low`）、固定的 snake_case 错误代码、Windows WSL 状态（`ready`、`unsupported_arm`、`missing_virt`、`missing_wsl`）以及宿主机信息（`host_os`、`install_format`、`runtime_backend`）。
- 桌面前置条件与更新：前置条件卡片操作结束时发送 `desktop_prereq_action`，携带前置条件（`apparmor_policy`、`wsl_install`、`wsl_memory`、`wsl_update`、`wsl_reboot`、`blocked`）、结果（`completed`、`reboot_required`、`declined`、`failed`）以及失败时的错误代码。更新检查结束时发送 `desktop_update_checked`，携带触发方式（`auto`、`manual`）、结果（`up_to_date`、`available`、`failed`、`unavailable`）、可选的已签名 `target_version` 以及宿主机信息。下载、安装或拒绝结束时发送 `desktop_update_action`，携带操作（`declined`、`download_started`、`download_completed`、`download_failed`、`install_started`、`install_completed`、`install_failed`）、可选的 `target_version` 以及宿主机信息。应用会自行将这些事件发送到 PostHog，因此从未完成的设置也会计入；电脑离线时，这些事件保存在磁盘上。它们只携带固定的枚举值、标识符形式的代码和版本：不包含路径、文件名、消息或更新器的原始错误。
- 桌面应用启动：每次打开应用时发送 `desktop_launched`，包含是否首次运行（`first_run`）以及上次运行如何结束（`previous_exit`：`none`, `clean`, `crash`, `killed`, `reboot`, `update`）。每个桌面事件还包含操作系统版本（`os_version`）、CPU 架构，以及应用、运行时和网页视图的版本（`shell_version`, `engine_version`, `webview_version`）。
- feedback_submitted 和 onboarding_survey_submitted：提交的反馈和首次设置调查的回答，附带来源、调查 id 和提示变体。只有在您勾选联系许可复选框时才会发送联系人姓名、电子邮件和公司。
- 前端使用：打开了哪些工具页面（`tool_opened`）、添加的文件（`file_added`，仅数量）、工具启动（`tool_started`）、下载（`result_downloaded`）、保存（`result_saved`）、搜索（`search`，仅结果数量）、批处理（`batch_processed`）、AI 功能包提示和请求（`ai_bundle_prompted`、`ai_bundle_requested`）、错误边界捕获的 React 崩溃（`tool_client_error`）、打开编辑器、使用编辑器工具、编辑器导出状态和失败原因（`editor_opened`、`editor_tool_used`、`editor_exported`）、打开流水线、添加步骤、保存和选择模板（`pipeline_opened`、`pipeline_step_added`、`pipeline_saved`、`pipeline_template_selected`）、点击入门任务（`starter_job_clicked`）和工具建议、在主页拖放文件（`home_file_dropped`）和工具建议（`home_tool_suggestion_clicked`）、显示并接受自动化提示，以及点击赞助商。
- 反馈提示：提示显示或关闭时（`feedback_prompt_shown`、`feedback_prompt_dismissed`），附带来源、调查 id、变体和关闭方式（`close`、`dont_ask_again` 或 `snooze`）。
- 降级运行：当一次运行的同步响应在上传完成后失败、浏览器回退到异步流式传输时发送 `tool_run_degraded`，包含工具 id、批处理标志、触发原因（`socket`、`timeout` 或 `http-<status>`，例如 `http-502`）以及是否已看到进度。
- 页面浏览：路由变化时的 `$pageview`、`$pageleave` 和 `$web_vitals`。发送前会移除查询字符串、片段、营销活动参数和广告点击 id。
- SnapOtter 公共网站：snapotter.com、docs.snapotter.com 和 demo.snapotter.com 是我们自己的营销和文档站点，与您的实例分开。官网和文档站使用 PostHog 收集页面浏览、点击、遮罩输入后的会话回放、热力图、无效点击和网页指标，使用第一方 Cookie 且没有同意横幅；三个站点还使用不使用 Cookie 的 Cloudflare Web Analytics。官网记录 `landing_cta_clicked`，包含点击了哪个按钮、所在位置、链接和页面语言。
- 崩溃报告：错误类型、经过脱敏的错误消息（已移除文件名、路径、电子邮件地址和带引号的值）、仅含文件基本名称的源堆栈，以及（AI 工具的）仅含文件基本名称的 Python 回溯。
- 桌面应用崩溃报告：当应用本身崩溃、停止响应，或无法设置或启动运行时时，即使运行时没有运行，应用也会自行向 Sentry 发送报告。报告包含故障类型、错误代码、函数地址、上述版本，以及用固定词语记录的应用最后几步操作。报告绝不包含日志文本、路径、文件名或应用内存的副本。

## 我们绝不收集的内容 {#what-we-never-collect}

- 文件名或路径
- 文件内容
- OCR 输出文本
- 图像元数据(EXIF)
- 提取的文档文本
- 您的账户身份

与任何服务器一样,PostHog 能看到每个请求来自的 IP 地址。浏览器分析通过您实例自己的 `/ingest` 代理发送,因此 PostHog 看到的是实例的地址,而不是最终用户的地址;服务器事件则发送一个占位符来代替。我们的 PostHog 项目会丢弃它看到的地址而不是存储它。

## 更新通知 {#update-notices}

开启分析期间,服务器每隔几小时会使用实例的匿名 ID 和版本向 PostHog 询问最新的 SnapOtter 版本是哪个。有更新版本时,管理员会看到一条带有发行说明链接的通知。关闭通知后,它会一直隐藏到下一个版本。不会替您安装或下载任何内容,关闭分析后服务器也不会再询问。

桌面应用的做法不同。它从不询问 PostHog，而是在启动一分钟后检查 `dl.snapotter.com` 是否有新版本，此后每天一次，使用不带任何标识符的普通请求。这项检查有自己的开关，即 SnapOtter 菜单中的 **Check for Updates Automatically**，默认开启，与分析开关相互独立。关闭后，SnapOtter 只会在你选择 **Check for Updates…** 时检查。在你同意之前，不会下载或安装任何内容。 开启分析时，应用会将检查结果和任何更新操作作为上方的桌面事件上报；关闭分析时，检查仍会运行，但不会上报任何内容。

## 关闭方法 {#turning-it-off}

管理员:在 Settings > System > Privacy 中将 "Anonymous Product Analytics" 关闭。它会立即停止，对整个实例生效，之后不会再向 PostHog 或 Sentry 发送任何内容。在桌面应用中，首次设置期间取消勾选 **分享匿名使用情况和崩溃报告** 复选框，会在运行时启动前达到同样效果。若要构建一个永远不会发送数据的镜像，请设置 `SNAPOTTER_ANALYTICS=off` 构建参数。在服务器环境中使用相同的 `SNAPOTTER_ANALYTICS=off` 写法，也能在运行时作为紧急关闭开关生效，无需重新构建，同时还可使用 `SNAPOTTER_TELEMETRY=off` 和 `ANALYTICS_ENABLED=false`（这些变量也接受 0 和 false）；已发布的 Docker Compose 文件会将这些变量转发给容器。关闭分析不会停止上文说明的桌面更新检查，也不会停止您自行发起的下载，例如更新以及来自 Hugging Face 的可选 AI 模型或功能包。

在桌面应用中，Settings > System > Privacy 是唯一可以关闭它的地方。运行时停止期间，应用也会记住你的选择，不发送任何内容，并删除仍在等待发送的报告。设置完成后才能使用该选项。如果希望在此之前也不发送任何内容，请在打开 SnapOtter 之前为你的用户账户设置环境变量 `SNAPOTTER_TELEMETRY=off`。

若要让新实例一开始就关闭分析，请在服务器首次启动之前，将 `SNAPOTTER_ANALYTICS_DEFAULT=off` 添加到服务器环境中。使用 Docker Compose 时，请把它放在应用服务的 `environment:` 下，因为只在 `.env` 中设置不会传到容器里。
