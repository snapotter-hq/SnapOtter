import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  apiProcessLookupCommand,
  parseApiEntry,
  readApiEntry,
} from "../../e2e-docker/api-entry.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const runScriptPath = path.join(root, "docker/s6/s6-rc.d/snapotter/run");
const embeddedMode = readFileSync(path.join(root, "tests/e2e-docker/embedded-mode.mjs"), "utf8");

describe("embedded lifecycle API process lookup", () => {
  it("matches the entry the s6 run script execs instead of the removed tsx path", () => {
    const entry = readApiEntry(runScriptPath);

    expect(entry).toBe("dist/index.js");
    expect(embeddedMode).toContain("s6-rc.d/snapotter/run");
    expect(embeddedMode).toContain("readApiEntry");
    expect(embeddedMode).toContain("apiProcessLookupCommand");
    expect(embeddedMode).not.toMatch(/src\\*\/index\.ts/);
  });

  it("reads the entry as the last argument of the exec line, past preload flags", () => {
    expect(
      parseApiEntry(
        "#!/bin/sh\nexec s6-setuidgid snapotter node --import ./dist/tracing.js dist/index.js\n",
      ),
    ).toBe("dist/index.js");
    expect(parseApiEntry("exec node dist/index.js # start\n")).toBe("dist/index.js");
    expect(() => parseApiEntry("#!/bin/sh\nnode dist/index.js\n")).toThrow(/exec line/);
    expect(() => parseApiEntry("exec node dist/index.js && true\n")).toThrow(/shell syntax/);
    expect(() => parseApiEntry("exec node 'bad entry.js'\n")).toThrow(/unexpected API entry/);
  });

  it("matches the node process by its entry anywhere in the command line", () => {
    const command = apiProcessLookupCommand("dist/index.js");

    expect(command).toContain('$2 == "node"');
    expect(command).toContain('index($0, "dist/index.js")');
    expect(() => apiProcessLookupCommand('dist/index.js"; rm -rf /')).toThrow(
      /unexpected API entry/,
    );
  });
});
