import { z } from "zod";

// Shared by every six-digit colour setting so a bad value answers with the
// shape instead of Zod's bare "Invalid" (#2286). The source is composed into
// the transparent variant below so the two cannot drift.
const HEX_COLOR_SOURCE = "#[0-9a-fA-F]{6}";

export const HEX_COLOR_MESSAGE = "Use a six-digit hex color like #000000";

export const hexColor = z.string().regex(new RegExp(`^${HEX_COLOR_SOURCE}$`), HEX_COLOR_MESSAGE);

/** A colour setting that also accepts the literal "transparent". */
export const transparentOrHexColor = z
  .string()
  .regex(
    new RegExp(`^(?:transparent|${HEX_COLOR_SOURCE})$`),
    `${HEX_COLOR_MESSAGE} or transparent`,
  );
