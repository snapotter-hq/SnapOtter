#!/usr/bin/env node
// Plan 5 W18: the Windows prerequisite cards, driven over CDP (cdp.mjs).
// run-prereq-sim.sh launches the app with a fake prerequisite file and calls
// this once per step; each call attaches, does one thing, and detaches.
//   node prereq-sim.mjs start                  first-run setup card: press Start
//   node prereq-sim.mjs card <testId>          wait for a card, check its text, screenshot it
//   node prereq-sim.mjs expect-text <testId> <substring>
//                                              wait for a card and check its text
//   node prereq-sim.mjs click <testId>         click a control on the card
//   node prereq-sim.mjs consent-and-apply      memory card: apply is disabled until consent
//   node prereq-sim.mjs past-prereqs           no WSL card left, setup moved on
import { connect, mainPage, noteJson, openTunnel, REMOTE_CDP_PORT, shot, waitFor } from "./cdp.mjs";

const [cmd, arg, extra] = process.argv.slice(2);
const SECONDS = Number(process.env.SIM_WAIT_S ?? 120);

const tunnel = await openTunnel(REMOTE_CDP_PORT);
const browser = await connect(tunnel);
const page = await mainPage(browser);

const count = (sel) => page.locator(sel).count();

/** The card the window shows now, for failure messages. */
async function showing() {
  const ids = await page
    .locator("[data-testid]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")))
    .catch(() => []);
  const text = await page
    .locator("main")
    .first()
    .innerText({ timeout: 1000 })
    .catch(() => "");
  return `${page.url()} [${ids.join(", ")}] ${text.replace(/\s+/g, " ").slice(0, 300)}`;
}

async function waitTestId(testId, seconds = SECONDS) {
  try {
    await page
      .getByTestId(testId)
      .first()
      .waitFor({ timeout: seconds * 1000 });
  } catch {
    throw new Error(`no ${testId} after ${seconds} s; the window shows ${await showing()}`);
  }
}

try {
  switch (cmd) {
    case "start":
      await waitTestId("setup-start");
      await shot(page, "sim-setup-start");
      await page.getByTestId("setup-start").click();
      break;
    case "card": {
      await waitTestId(arg);
      const text = await page.getByTestId(arg).first().innerText();
      if (text.trim().length < 20)
        throw new Error(`card ${arg} has no text: ${JSON.stringify(text)}`);
      // A card's strings are keys looked up in the locale; a missing one
      // renders as the bare key (camelCase, no spaces).
      const bare = text.split("\n").filter((l) => /^[a-z]+[A-Z][A-Za-z]+$/.test(l.trim()));
      if (bare.length) throw new Error(`card ${arg} shows untranslated keys: ${bare.join(", ")}`);
      await shot(page, `sim-${arg}`);
      noteJson(`sim-${arg}`, { text });
      console.log(`text ${arg}: ${text.replace(/\s+/g, " ").trim()}`);
      break;
    }
    case "expect-text": {
      await waitTestId(arg);
      let text = "";
      try {
        await waitFor(
          `${arg} to show ${JSON.stringify(extra ?? "")}`,
          SECONDS,
          async () => {
            text = (await page.getByTestId(arg).first().innerText()).replace(/\s+/g, " ").trim();
            return !extra || text.includes(extra);
          },
          250,
        );
      } catch (error) {
        throw new Error(`${error.message}: ${text.slice(0, 300)}`);
      }
      console.log(`text ${arg}: ${text}`);
      break;
    }
    case "click":
      await waitTestId(arg);
      await page.getByTestId(arg).first().click();
      break;
    case "consent-and-apply": {
      await waitTestId("wsl-card-wsl_memory");
      const apply = page.getByTestId("wsl-memory-apply");
      if (!(await apply.isDisabled())) throw new Error("apply was enabled before consent");
      await page.getByTestId("wsl-memory-consent").click();
      if (await apply.isDisabled()) throw new Error("apply stayed disabled after consent");
      await shot(page, "sim-memory-consented");
      await apply.click();
      break;
    }
    case "past-prereqs":
      await waitFor(
        "setup to move past the WSL cards",
        Number(process.env.SIM_PAST_S ?? 300),
        async () => {
          if ((await count("[data-testid=setup-error]")) > 0)
            throw new Error(`the error card showed: ${await showing()}`);
          if ((await count('[data-testid^="wsl-card-"]')) > 0) return false;
          return (
            (await count("[data-testid=setup-progress]")) > 0 ||
            /^http:\/\/127\.0\.0\.1:/.test(page.url())
          );
        },
        500,
      ).catch(async (e) => {
        throw new Error(`${e.message}; the window shows ${await showing()}`);
      });
      await shot(page, "sim-past-prereqs");
      break;
    default:
      console.error(
        "usage: prereq-sim.mjs start|card|expect-text|click|consent-and-apply|past-prereqs [testId] [text]",
      );
      process.exitCode = 2;
  }
  if (process.exitCode !== 2) console.log(`ok ${cmd} ${arg ?? ""}`);
} catch (error) {
  console.log(`FAIL ${cmd} ${arg ?? ""}: ${error.message}`);
  await shot(page, `sim-fail-${cmd}-${arg ?? ""}`);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  tunnel.close();
}
process.exit(process.exitCode ?? 0);
