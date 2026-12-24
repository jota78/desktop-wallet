// What the wallet reads of a validator that belongs to an account: the entry of the network's validator list that
// the account's own validator name and address point to. Nothing here signs or builds a transaction.

import type { AccountInfo, InactiveResignation, ValidatorInfo } from "./chainTypes";

/**
 * The account's validator in the network's list: the entry with the account's validator name and
 * the account's own address, or undefined. An entry of that name under another address is not the
 * account's.
 */
export function ownValidator(info: AccountInfo, validators: readonly ValidatorInfo[]): ValidatorInfo | undefined {
  const name = info.validatorName;
  return name === undefined ? undefined : validators.find(validator => validator.name === name && validator.address === info.address);
}

/**
 * Why the network itself resigned a validator (`resignation` of the relay's `Validator`, api.md 4.14), or null when
 * the validator resigned itself or the relay does not say. It only explains a status, so a member that cannot be
 * read is left out and never fails the read of the validator.
 */
export function inactiveResignation(status: unknown, resignation: unknown): InactiveResignation | null {
  if (status !== "resigned_temporary" || typeof resignation !== "object" || resignation === null) return null;
  const cause = resignation as Readonly<Record<string, unknown>>;
  if (cause["reason"] !== "inactivity") return null;
  const whole = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
  return { lastRound: whole(cause["last_inactive_round"]), revokeFrom: whole(cause["earliest_revoke_height"]) };
}

/** What the validator pages say first about such a resignation. */
export function inactiveText({ lastRound }: InactiveResignation): string {
  return `The network resigned this validator for now, because it forged no block for several rounds${lastRound === null ? "" : `, up to round ${lastRound.toLocaleString("en")}`}.`;
}

/** When it can be revoked: the relay takes the revocation only with the forger's attestation (operations.md 7.5). */
export function revokeWhen({ revokeFrom }: InactiveResignation): string {
  return `${revokeFrom === null ? "" : ` from block ${revokeFrom.toLocaleString("en")} on`}, while its forger runs`;
}
