---
description: Connect OpenWebUI or another OpenAPI tool server to SnapOtter, and learn which endpoints work from a chat client.
---

# OpenWebUI and OpenAPI tool servers {#openwebui-and-openapi-tool-servers}

SnapOtter publishes its full OpenAPI 3.1 document at two public URLs:

| Format | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Both describe the same API. OpenWebUI and most OpenAPI tool servers fetch the JSON form.

## Connect OpenWebUI {#connect-openwebui}

1. In SnapOtter, open Settings and create an API key under API Keys. The key starts with `si_` and is shown once.
2. In OpenWebUI, open Settings > Integrations (the admin section) and open Tools. Click the plus beside Connectors (or External Tool Servers) and add an OpenAPI connector.
3. Set the base URL to `http://<snapotter-host>:1349`. In the Advanced section, set the openapi.json URL or path to /api/v1/openapi.json.
4. Set authentication to Bearer and paste the `si_...` key.
5. Save, verify the connection, enable the tools, and start a chat.

If SnapOtter runs under a `BASE_PATH` such as `/snapotter`, put the prefix in the base URL (`http://host/snapotter`) and keep the openapi.json path at /api/v1/openapi.json. The spec's `servers` entry follows `BASE_PATH`, so requests the tool server makes stay under the prefix.

When OpenWebUI and SnapOtter run in separate containers, `localhost` points at the OpenWebUI container. Use a hostname both containers resolve, such as the Compose service name (`http://snapotter:1349`) or your LAN address. If the API is reachable from the host browser but not from OpenWebUI, this is usually why.

## What works from a chat client {#what-works-from-a-chat-client}

Read-only and JSON-in routes work over OpenAPI, and so do the admin and metadata endpoints the API key is allowed to call. Examples include `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular`, and `GET /api/v1/meme-templates/list`. The key's user and role decide which of these succeed.

## What does not work over raw OpenAPI {#what-does-not-work-over-raw-openapi}

Almost every tool route takes `multipart/form-data` with a binary `file` part. Generic OpenAPI tool runners build JSON arguments from the model's reply and cannot synthesize a binary file upload, so a prompt like "resize this image" has nothing to send. Batch and pipeline steps that need a file hit the same limit, and long-running tools return `202 Accepted` with a job that finishes later. See [Progress Tracking](/api/rest#progress-tracking) for the async contract.

Uploading a file to the library first does not remove the limit on its own. The `fileId` form field selects an existing library item for a tool call, but the tool route still requires a multipart request with a file part.

For file workflows, use one of these paths instead:

- **A first-party MCP server.** It accepts local paths, library `fileId`s, or URLs, and handles the upload, async wait, and download under the hood. Requested in [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **A custom tool or script.** Send the multipart request with an API key, then fetch `downloadUrl` when the job finishes. The [REST API Reference](/api/rest#using-tools) shows the request shape.

## Troubleshooting {#troubleshooting}

- A `401` on every call means the key is missing, expired, or lacks permission for that route.
- A `404` on the spec URL usually means the wrong host or port, or a missing `BASE_PATH` prefix.
- An empty tool list after a successful fetch usually means the tool server could not reach the API host, not that the spec is incomplete. The spec lists every route.

The interactive reference at `/api/docs` uses the same source document, so anything absent there is absent from the served spec too.
