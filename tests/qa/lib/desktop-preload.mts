/**
 * Preload for the tsx lanes against a desktop app (see desktop-session.ts):
 *
 *   QA_BASE_URL=http://127.0.0.1:1349 QA_DESKTOP_SESSION_FILE=.../session.json \
 *     ./apps/api/node_modules/.bin/tsx --import ./tests/qa/lib/desktop-preload.mts \
 *     tests/qa/api-sweep.mts canonical
 *
 * tests/qa/desktop-run.sh sets all of this up.
 */

import { desktopSession, installDesktopFetch } from "./desktop-session.js";

const session = desktopSession();
if (!session) {
  throw new Error("desktop-preload: set QA_DESKTOP_SESSION_FILE or QA_DESKTOP_TOKEN");
}
const base = process.env.QA_BASE_URL;
if (!base) throw new Error("desktop-preload: QA_BASE_URL is required");
installDesktopFetch(base, session);
