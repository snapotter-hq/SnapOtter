---
description: "将 OpenWebUI 或其他 OpenAPI 工具服务器连接到 SnapOtter，并了解哪些端点可以从聊天客户端使用。"
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 48c4a290f950
i18n_hash_version: 2
---

# OpenWebUI 与 OpenAPI 工具服务器 {#openwebui-and-openapi-tool-servers}

SnapOtter 在两个公开 URL 上发布完整的 OpenAPI 3.1 文档：

| 格式 | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

两者描述同一个 API。OpenWebUI 和大多数 OpenAPI 工具服务器会获取 JSON 形式。

## 连接 OpenWebUI {#connect-openwebui}

1. 在 SnapOtter 中打开设置，在 API 密钥下创建 API 密钥。密钥以 `si_` 开头，只显示一次。
2. 在 OpenWebUI 中打开设置 > 集成（管理部分），然后打开工具。点击 Connectors（或 External Tool Servers）旁的加号，添加 OpenAPI 连接器。
3. 将基础 URL 设置为 `http://<snapotter-host>:1349`。在高级部分，将 openapi.json 的 URL 或路径设置为 /api/v1/openapi.json。
4. 将身份验证设置为 Bearer，并粘贴 `si_...` 密钥。
5. 保存，验证连接，启用工具，然后开始聊天。

如果 SnapOtter 运行在 `/snapotter` 这样的 `BASE_PATH` 下，请将前缀放入基础 URL（`http://host/snapotter`），并将 openapi.json 路径保留为 /api/v1/openapi.json。规范的 `servers` 条目会遵循 `BASE_PATH`，因此工具服务器发出的请求会保留在该前缀下。

当 OpenWebUI 和 SnapOtter 运行在不同容器中时，`localhost` 指向 OpenWebUI 容器。请使用两个容器都能解析的主机名，例如 Compose 服务名（`http://snapotter:1349`）或你的局域网地址。如果 API 可以从主机浏览器访问，但从 OpenWebUI 访问不到，通常就是这个原因。

## 聊天客户端中可用的功能 {#what-works-from-a-chat-client}

只读路由和 JSON 输入路由可通过 OpenAPI 工作，API 密钥有权调用的管理和元数据端点也是如此。示例包括 `GET /api/v1/config/auth`、`GET /api/v1/features`、`GET /api/v1/tools/popular` 和 `GET /api/v1/meme-templates/list`。密钥的用户和角色决定其中哪些会成功。

## 原生 OpenAPI 无法完成的功能 {#what-does-not-work-over-raw-openapi}

几乎所有工具路由都接受带二进制 `file` 部分的 `multipart/form-data`。通用 OpenAPI 工具运行器会根据模型回复构造 JSON 参数，无法生成二进制文件上传，因此“resize this image”这样的提示没有可发送的内容。需要文件的批处理和流水线步骤会遇到同样的限制，长时间运行的工具会返回 `202 Accepted`，任务稍后完成。异步约定参见 [Progress Tracking](/zh-CN/api/rest#progress-tracking)。

先把文件上传到文件库并不能自行消除这一限制。`fileId` 表单字段会为工具调用选择现有的文件库条目，但工具路由仍然要求带文件部分的 multipart 请求。

对于文件工作流，请改用以下路径之一：

- **自建 MCP 服务器。** 它接受本地路径、文件库 `fileId` 或 URL，并在后台处理上传、异步等待和下载。已在 [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710) 中提出请求。
- **自建工具或脚本。** 携带 API 密钥发送 multipart 请求，然后在任务完成后获取 `downloadUrl`。[REST API Reference](/zh-CN/api/rest#using-tools) 展示了请求形式。

## 故障排除 {#troubleshooting}

- 每次调用都返回 `401` 表示密钥缺失、已过期，或没有该路由的权限。
- 规范 URL 返回 `404` 通常表示主机或端口错误，或缺少 `BASE_PATH` 前缀。
- 成功获取后工具列表为空通常表示工具服务器无法访问 API 主机，而不是规范不完整。规范列出了每条路由。

`/api/docs` 上的交互式参考使用同一份源文档，因此那里缺少的内容在提供的规范中也会缺少。
