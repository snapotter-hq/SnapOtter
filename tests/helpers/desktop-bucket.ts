import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Its own process, because the tests block in spawnSync while the scripts
// download back what they uploaded.
const SERVER = `
const { createServer } = require("node:http");
const { existsSync, readFileSync, statSync } = require("node:fs");
const path = require("node:path");
const root = process.argv[1];
const server = createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split("?")[0]));
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  const body = readFileSync(file);
  res.writeHead(200, { "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
`;

const BUCKET = "snapotter-downloads";
export const R2_ENV = {
  R2_ACCOUNT_ID: "acct123",
  R2_ACCESS_KEY_ID: "AKIDSECRETVALUE",
  R2_SECRET_ACCESS_KEY: "SECRETKEYVALUE",
  R2_BUCKET: BUCKET,
};

export interface Bucket {
  /** The objects, as files under their keys. */
  dir: string;
  /** Where the public would download them. */
  base: string;
  env: Record<string, string>;
  /** Every aws call so far, one argv per line. */
  calls(): string[];
  /** The credentials and checksum setting each call saw. */
  callEnv(): string;
  /** Keys uploaded so far, in order. */
  puts(): string[];
}

/**
 * Directories that stand in for the R2 bucket: an aws CLI that reads and
 * writes one, and a web server that plays dl.snapotter.com.
 */
export async function startBuckets() {
  const root = mkdtempSync(path.join(tmpdir(), "so-desktop-buckets-"));
  const server = spawn(process.execPath, ["-e", SERVER, root], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const port = await new Promise<string>((resolve, reject) => {
    server.stdout.once("data", (data) => resolve(String(data).trim()));
    server.once("exit", (code) => reject(new Error(`the bucket server exited with ${code}`)));
  });
  let count = 0;
  return {
    create(): Bucket {
      const name = `bucket-${count++}`;
      const dir = path.join(root, name);
      mkdirSync(dir);
      const log = path.join(root, `${name}.log`);
      const stub = path.join(root, `${name}-aws`);
      writeFileSync(log, "");
      writeFileSync(`${log}.env`, "");
      writeFileSync(
        stub,
        `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
printf '%s %s %s\\n' "$AWS_ACCESS_KEY_ID" "$AWS_SECRET_ACCESS_KEY" "$AWS_REQUEST_CHECKSUM_CALCULATION" >> "${log}.env"
all="$*"; last=""; prev=""; prefix=""
for a in "$@"; do prev=$last; last=$a; [ "$prev" != --prefix ] || prefix=$a; done
case "$all" in
  "s3api list-objects-v2 "*)
    keys=$(cd "${dir}" && find . -type f | sed 's|^\\./||' | awk -v p="$prefix" 'index($0, p) == 1' | sort)
    echo "\${keys:-None}" ;;
  "s3 cp "*)
    case "$last" in
      s3://*) to="${dir}/\${last#s3://${BUCKET}/}"; mkdir -p "$(dirname "$to")"; cp "$prev" "$to" ;;
      *) cp "${dir}/\${prev#s3://${BUCKET}/}" "$last" ;;
    esac ;;
  "s3 rm "*) rm -rf "${dir}/\${last#s3://${BUCKET}/}" ;;
  *) echo "unexpected aws call: $all" >&2; exit 1 ;;
esac
`,
      );
      chmodSync(stub, 0o755);
      const base = `http://127.0.0.1:${port}/${name}`;
      const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
      return {
        dir,
        base,
        env: {
          ...R2_ENV,
          AWS: stub,
          SNAPOTTER_DL_BASE: base,
          SNAPOTTER_RUNTIME_BASE: `${base}/runtime`,
        },
        calls,
        callEnv: () => readFileSync(`${log}.env`, "utf8"),
        puts: () =>
          calls()
            .filter((line) => line.startsWith("s3 cp ") && / s3:\/\/\S+$/u.test(line))
            .map((line) => line.slice(line.lastIndexOf(" ") + `s3://${BUCKET}/`.length + 1)),
      };
    },
    stop() {
      server.kill();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
