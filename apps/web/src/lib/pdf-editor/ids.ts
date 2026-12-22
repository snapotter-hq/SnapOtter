// 64 symbols, so masking a random byte with 63 is unbiased. Every symbol is
// valid under the server's idSchema (/^[A-Za-z0-9_-]{1,64}$/).
const ALPHABET = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";
const DEFAULT_LENGTH = 21;

export type IdFactory = () => string;

/** Random id for pages, objects and assets created in the editor. */
export function newId(length = DEFAULT_LENGTH): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let id = "";
  for (const byte of bytes) id += ALPHABET[byte & 63];
  return id;
}
