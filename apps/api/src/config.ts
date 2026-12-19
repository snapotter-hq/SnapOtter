import "dotenv/config";
import { loadEnv, publishSidecarEnv } from "./lib/env.js";

export const env = loadEnv();
publishSidecarEnv(env);
// The parsed copy above is the only one the app reads. Without this, every
// child spawned without an env option (ffmpeg, LibreOffice, Ghostscript)
// would inherit the desktop launch token. The process's own /proc environ
// still holds it, which the desktop threat model accepts (spec §3.2).
delete process.env.SNAPOTTER_DESKTOP_TOKEN;
