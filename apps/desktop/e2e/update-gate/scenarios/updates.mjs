// The self-updating packages: Windows installer, macOS app and AppImage. The
// old test build finds, downloads, verifies and installs through its own
// updater code; SNAPOTTER_TEST_UPDATE_ACCEPT only presses the button.
import path from "node:path";
import { MINUTE } from "../app.mjs";
import { MODES } from "../feed.mjs";
import { assertStillThere, connect, makeSomething } from "../library.mjs";

const REFUSALS = {
  tampered: { log: "updates: download failed: .*", downloads: true },
  relabelled: { log: "updates: download failed: .*", downloads: true },
  cut: { log: "updates: download failed: .*", downloads: true },
  // Refused by its key id, before anything is downloaded.
  "wrong-signer": { log: "updates: check failed: .*unknown key.*", downloads: false },
  older: { log: "updates: up to date", downloads: false },
};
export const CASES = [...Object.keys(REFUSALS), "killed", "good"];
export const SERVES = MODES;

/** Must never appear when an update is refused. */
const ACCEPTED = "updates: (?:downloaded and verified|installed) .*";

export async function run(ctx) {
  const { app, feed, step, cases, repo } = ctx;
  const accept = { ...ctx.env, SNAPOTTER_TEST_UPDATE_ACCEPT: "1" };
  let { made } = ctx;

  if (ctx.engine && !made) {
    await step("the old version installs the engine and saves a file", async () => {
      const session = path.join(ctx.work, "session.json");
      app.launch({ ...ctx.env, SNAPOTTER_TEST_SESSION_FILE: session }, ["--resume-setup"]);
      made = await makeSomething(await connect(app, session, 45 * MINUTE), repo);
      await app.stop();
    });
  }

  for (const name of cases.filter((c) => c in REFUSALS)) {
    const { log, downloads } = REFUSALS[name];
    await step(`${name}: refused, and the old version stays`, async () => {
      feed.serve(ctx.served(name));
      app.launch(accept);
      const [line] = await app.waitForLog(new RegExp(`${log}|${ACCEPTED}`, "u"));
      if (new RegExp(ACCEPTED, "u").test(line)) {
        // Let the installer finish, so nothing is left running behind the test.
        await ctx.assertUpdated().catch((e) => console.log(e.message));
        throw new Error(`the app accepted it: ${line}`);
      }
      if (feed.packageRequested() !== downloads) {
        throw new Error(downloads ? "the package was never downloaded" : "it was downloaded");
      }
      ctx.assertOld();
      if (!app.running()) throw new Error("the app died instead of refusing the update");
      await app.stop();
      return line;
    });
  }

  if (cases.includes("killed")) {
    await step("killed: the app dies halfway through the download, then works", async () => {
      feed.serve(ctx.served("stalled"));
      app.launch(accept);
      await ctx.within("half the package to arrive", feed.halfway());
      await app.stop({ force: true });
      ctx.assertOld();
      // The next launch works and finds the update again: nothing is wedged.
      app.launch(ctx.env);
      await app.waitForLog(/updates: .* is available/u);
      ctx.assertOld();
      await app.stop();
    });
  }

  if (cases.includes("good")) {
    await step("good: installs, restarts as the new version and keeps its data", async () => {
      feed.serve(ctx.served("good"));
      app.launch(accept);
      const [line] = await app.waitForLog(
        /updates: (?:downloaded and verified|download failed|check failed|up to date).*/u,
        ctx.live ? 10 * MINUTE : undefined,
      );
      if (!line.includes("downloaded and verified")) throw new Error(line);
      await ctx.assertUpdated();
      if (made) await assertStillThere(app, made);
      await app.stop();
    });
  }
  return { made };
}
