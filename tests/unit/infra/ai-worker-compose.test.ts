// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match Compose interpolation syntax.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * The remote AI worker's Compose example (#6352). It has to boot the worker
 * run mode in docker/entrypoint.sh, not the app: an unset SNAPOTTER_ROLE with
 * no database URLs would start embedded Postgres and Redis on the GPU box.
 */

const root = resolve(import.meta.dirname, "../../..");

interface WorkerService {
  image?: string;
  container_name?: string;
  command?: string[];
  entrypoint?: string[];
  environment?: string[];
  ports?: string[];
  volumes?: string[];
  profiles?: string[];
  security_opt?: string[];
  healthcheck?: { test?: string[] };
}

const compose = load(
  readFileSync(resolve(root, "docker/docker-compose-ai-worker.yml"), "utf8"),
) as { services: Record<string, WorkerService> };
const worker = compose.services["ai-worker"];
const ocrInstall = compose.services["ocr-install"];

function env(): Map<string, string> {
  return envFor(worker);
}

function envFor(service: WorkerService | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of service?.environment ?? []) {
    const eq = entry.indexOf("=");
    if (eq > 0) map.set(entry.slice(0, eq), entry.slice(eq + 1));
  }
  return map;
}

describe("docker/docker-compose-ai-worker.yml", () => {
  it("runs the worker by default and gates the OCR installer behind a profile", () => {
    expect(Object.keys(compose.services)).toEqual(["ai-worker", "ocr-install"]);
    expect(worker?.image).toBe("snapotter/snapotter:latest");
    expect(env().get("SNAPOTTER_ROLE")).toBe("ai-worker");
    expect(worker?.profiles).toBeUndefined();
    expect(ocrInstall?.profiles).toEqual(["ocr-install"]);
  });

  it("runs the API image once against the worker data volume to install Accurate OCR", () => {
    expect(ocrInstall?.image).toBe(worker?.image);
    expect(envFor(ocrInstall).has("SNAPOTTER_ROLE")).toBe(false);
    expect(ocrInstall?.volumes).toEqual([
      "SnapOtter-ai-worker-data:/data",
      "SnapOtter-ai-worker-workspace:/tmp/workspace",
    ]);
    expect(ocrInstall?.ports).toBeUndefined();
    expect(ocrInstall?.security_opt).toContain("no-new-privileges:true");
    expect(ocrInstall?.container_name).toBe("SnapOtter-ai-worker-ocr");
  });

  it("refuses to start without a token instead of crash-looping", () => {
    // `:?` makes `docker compose up` stop with the message; the entrypoint's
    // own check covers `docker run`.
    expect(env().get("AI_REMOTE_TOKEN")).toMatch(/^\$\{AI_REMOTE_TOKEN:\?.+\}$/);
  });

  it("names no database or queue, which the worker never uses", () => {
    for (const name of ["DATABASE_URL", "DATABASE_MIGRATION_URL", "REDIS_URL"]) {
      expect(env().has(name), name).toBe(false);
    }
  });

  it("publishes and health-checks the port remote_server.py binds", () => {
    expect(env().get("AI_REMOTE_PORT")).toBe("${AI_REMOTE_PORT:-13590}");
    expect(worker?.ports).toEqual(["${AI_REMOTE_PORT:-13590}:${AI_REMOTE_PORT:-13590}"]);
    expect(worker?.healthcheck?.test?.join(" ")).toContain(
      "http://localhost:${AI_REMOTE_PORT:-13590}/livez",
    );
  });

  it("forwards the accurate OCR queue limit with the server default", () => {
    expect(env().get("AI_REMOTE_MAX_OCR_QUEUE")).toBe("${AI_REMOTE_MAX_OCR_QUEUE:-8}");
  });

  it("uses the entrypoint's default worker port", () => {
    const lib = readFileSync(resolve(root, "docker/embedded-lib.sh"), "utf8");
    expect(lib).toMatch(/^AI_WORKER_DEFAULT_PORT=13590$/m);
    const server = readFileSync(resolve(root, "packages/ai/python/remote_server.py"), "utf8");
    expect(server).toMatch(/^DEFAULT_PORT = 13590$/m);
  });

  it("forwards MAX_OCR limits with defaults matching remote_ocr.py", () => {
    const remoteOcr = readFileSync(resolve(root, "packages/ai/python/remote_ocr.py"), "utf8");
    const pixelsMatch = remoteOcr.match(/^DEFAULT_MAX_INPUT_PIXELS\s*=\s*([0-9_]+)$/m);
    const pagesMatch = remoteOcr.match(/^DEFAULT_MAX_PDF_PAGES\s*=\s*([0-9_]+)$/m);
    expect(pixelsMatch).not.toBeNull();
    expect(pagesMatch).not.toBeNull();

    const expectedPixels = pixelsMatch?.[1]?.replaceAll("_", "");
    const expectedPages = pagesMatch?.[1]?.replaceAll("_", "");

    expect(env().get("MAX_OCR_INPUT_PIXELS")).toBe(`\${MAX_OCR_INPUT_PIXELS:-${expectedPixels}}`);
    expect(env().get("MAX_OCR_PDF_PAGES")).toBe(`\${MAX_OCR_PDF_PAGES:-${expectedPages}}`);
  });
});
