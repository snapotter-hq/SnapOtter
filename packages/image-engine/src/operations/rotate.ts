import type { RotateOptions, Sharp } from "../types.js";

export async function rotate(image: Sharp, options: RotateOptions): Promise<Sharp> {
  const { angle, background, transparent } = options;

  const isMultipleOf90 = angle % 90 === 0;

  if (isMultipleOf90) {
    return image.rotate(angle);
  }

  // Black stays the default so existing callers keep byte-identical corners;
  // transparency is opt-in, and `background` still wins when a caller passes both.
  return image.rotate(angle, {
    background: background ?? (transparent ? "#00000000" : "#000000"),
  });
}
