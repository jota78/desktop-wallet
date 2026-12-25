// A wallet kept from before the profile password still has its previous password, and gets the profile password the
// first time it signs. The screens that open the wallet's key themselves (WalletOperationFlow and PqSendFlow have the
// same field of their own) ask for that password here.
import { useRef, useState } from "react";
import { PqError } from "./pqKeys";
import type { AccountOperations } from "./walletOperations";

/** Whether the wallet did not open because its previous password is still needed. */
export const needsPreviousPassword = (reason: unknown): boolean => reason instanceof PqError && reason.code === "LegacyWalletPasswordRequired";

export function useLegacyUnlock(operations: Pick<AccountOperations, "isUnlocked" | "unlock">, walletName: string) {
  const [needed, setNeeded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** Opens the wallet's key, with the previous password when an earlier try said that it is needed. */
  async function open(stillOpen: () => boolean) {
    const entered = needed ? input.current?.value ?? "" : undefined;
    if (input.current) input.current.value = "";
    if (entered === "") throw new Error(`Enter the previous password of ${walletName} to update it to your profile password.`);
    try {
      await operations.unlock(stillOpen, entered);
    } catch (reason) {
      if (needsPreviousPassword(reason)) setNeeded(true);
      throw reason;
    }
    setNeeded(false);
  }
  const field = needed && !operations.isUnlocked()
    ? <label className="field"><span>Previous password of {walletName}</span><input ref={input} type="password" autoComplete="off" /><small>Enter this wallet’s previous password once to update it to your profile password.</small></label>
    : null;
  return { open, field, needed };
}
