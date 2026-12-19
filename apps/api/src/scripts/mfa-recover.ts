import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runRecoveryMain } from "./admin-recovery.js";

export {
  type CreateAdminResult,
  createAdminUser,
  type DisableMfaResult,
  disableUserMfa,
  generateRecoveryPassword,
  mfaStatus,
  type ResetPasswordResult,
  resetMfaPolicy,
  resetUserPassword,
  runRecoveryCli,
  runRecoveryMain,
  type UnlockUserResult,
  unlockUser,
} from "./admin-recovery.js";

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  void runRecoveryMain(process.argv.slice(2));
}
