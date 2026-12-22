import type { EditDocument, ExportOptions } from "@snapotter/shared";

/*
 * Export options. Flatten, scrub and linearize are plain document settings
 * (undoable, kept in drafts). Encryption is not: its passwords travel only in
 * the one save request that asks for them and never enter the edit document,
 * its history or a draft.
 */

export type Encryption = NonNullable<ExportOptions["encrypt"]>;
export type PasswordStrength = "empty" | "weak" | "fair" | "strong";

export const PERMISSION_KEYS = [
  "allowPrint",
  "allowCopy",
  "allowModify",
  "allowAnnotate",
  "allowFillForms",
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

/** A rough guide for the hint under a password field, not a policy. */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length === 0) return "empty";
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (password.length >= 14 || (password.length >= 10 && classes >= 3)) return "strong";
  if (password.length >= 8 && classes >= 2) return "fair";
  return "weak";
}

export type EncryptProblem = "ownerRequired" | "ownerMismatch" | "userMismatch" | null;

export function encryptProblem(input: {
  ownerPassword: string;
  ownerConfirm: string;
  userPassword: string;
  userConfirm: string;
}): EncryptProblem {
  if (input.ownerPassword.length === 0) return "ownerRequired";
  if (input.ownerPassword !== input.ownerConfirm) return "ownerMismatch";
  if (input.userPassword !== input.userConfirm) return "userMismatch";
  return null;
}

/** The document one protected save sends: the store's document is never changed. */
export function withEncryption(doc: EditDocument, encrypt: Encryption): EditDocument {
  return { ...doc, export: { ...doc.export, encrypt } };
}
