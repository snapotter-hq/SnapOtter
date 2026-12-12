import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface MockResponse {
  status: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export type MockHandler = (
  request: RecordedRequest,
  index: number,
) => MockResponse | Promise<MockResponse>;

export interface MockServer {
  url: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

/**
 * A real HTTP server on an ephemeral port, so the CLI goes through fetch,
 * multipart, redirects and timeouts exactly as it does against SnapOtter.
 */
export async function startMockServer(handler: MockHandler): Promise<MockServer> {
  const requests: RecordedRequest[] = [];
  const server = createServer((req, res) => {
    void handle(req, res, handler, requests);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((done, fail) => {
        server.close((err) => (err ? fail(err) : done()));
      });
    },
  };
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  handler: MockHandler,
  requests: RecordedRequest[],
): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const recorded: RecordedRequest = {
    method: req.method ?? "GET",
    url: req.url ?? "/",
    headers: req.headers,
    body: Buffer.concat(chunks),
  };
  requests.push(recorded);
  try {
    const response = await handler(recorded, requests.length - 1);
    res.writeHead(response.status, response.headers ?? {});
    res.end(response.body ?? "");
  } catch (err) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end((err as Error).message);
  }
}
