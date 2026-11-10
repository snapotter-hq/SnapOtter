import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";

// Test-only minisign signer in Tauri's wrapping (base64 around the minisign
// file), so verifier tests need no CLI and no key on disk.
export interface TestKey {
  privateKey: KeyObject;
  keyId: Buffer;
  publicKey: string;
}

export function makeTestKey(): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const keyId = randomBytes(8);
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url");
  const file = `untrusted comment: minisign public key: ${keyId.toString("hex").toUpperCase()}\n${Buffer.concat([Buffer.from("Ed"), keyId, raw]).toString("base64")}\n`;
  return { privateKey, keyId, publicKey: Buffer.from(file).toString("base64") };
}

export function signTauri(
  message: Buffer,
  key: TestKey,
  { legacy = false, comment = "timestamp:1762743600\tfile:runtime-manifest.json" } = {},
): string {
  const signed = legacy ? message : createHash("blake2b512").update(message).digest();
  const signature = sign(null, signed, key.privateKey);
  const blob = Buffer.concat([Buffer.from(legacy ? "Ed" : "ED"), key.keyId, signature]);
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key.privateKey);
  const file = `untrusted comment: signature from tauri secret key\n${blob.toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`;
  return Buffer.from(file).toString("base64");
}
