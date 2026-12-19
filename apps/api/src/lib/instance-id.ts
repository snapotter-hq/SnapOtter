import { randomUUID } from "node:crypto";
import { logger } from "./logger.js";
import { ensureSetting } from "./settings-helpers.js";

/**
 * The anonymous id on every analytics event and Sentry error, created once and
 * kept in the settings table. An existing row always wins; `seed`
 * (SNAPOTTER_INSTANCE_ID, already validated by the env schema) is used only on
 * first boot. If a concurrent replica stored an id first, that id wins too.
 */
export async function ensureInstanceId(seed: string): Promise<string> {
  const stored = await ensureSetting("instance_id", () => seed || randomUUID());
  if (seed && seed !== stored) {
    logger.warn(
      { storedId: stored, seed },
      "SNAPOTTER_INSTANCE_ID differs from the instance id already stored; keeping the stored id",
    );
  }
  return stored;
}
