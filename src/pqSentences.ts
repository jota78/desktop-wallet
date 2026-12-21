// The words for a refusal: the shared table (shared/wallet-ops/pqSentences), and what this app says differently where
// its own screens (the asset group, the locks, the swaps, the keys) make the shared sentence wrong or empty. The shared
// folder is a copy kept equal to the other wallets, so nothing is changed there.

import { sentenceFor as sharedSentenceFor, type Details, type Phase } from "./shared/wallet-ops/pqSentences";

export * from "./shared/wallet-ops/pqSentences";

const KEY_REFUSALS = {
  key_equals_account_key: "This is already a key of this account. Choose another wallet and review again. Nothing was sent.",
  key_in_use: "The network already knows this key. Choose a wallet with an unused key and review again. Nothing was sent.",
  key_is_validator_key: "A validator already uses this key. Choose another wallet and review again. Nothing was sent."
};

/** The shared review exposes the displayed refusal. These replies need a different member. */
export function needsDifferentMember(message: string): boolean {
  return Object.values(KEY_REFUSALS).includes(message);
}

/** The node's refusals worded here, by their stable code: each one says what to look at, and that nothing moved. */
const OWN_REFUSALS: Readonly<Record<string, string>> = {
  // The same code answers a short ROOT balance and a short asset balance: the sentence names both.
  insufficient_balance: "The account does not hold enough for this amount and the fee. The amount is taken from the asset being sent and the fee from ROOT: check both balances.",
  // The node's view of the account cannot place a claim of a lock that is not there, or an accept by the holder: it is not an outage.
  view_unavailable: "The node could not place this transaction among the account's waiting transactions. If you are claiming a lock or accepting an authority, check that the lock or the offer is still open and meant for this account. Then try again.",
  ...KEY_REFUSALS,
};

/** Why the plugin refused to build a name claim from a pasted permission, by its problem code. */
const PERMISSION_PROBLEMS: Readonly<Record<string, string>> = {
  "stale-authorization": "This permission is no longer valid: the holder has sent a transaction since signing it. Ask the holder for a new one.",
  "authorization-expired": "This permission has expired. Ask the holder for a new one.",
  "claim-not-first": "A name can be claimed only with an account's first transaction, and this account has already sent one.",
};

/** The words for a refusal of a send step, or undefined when no table has any for `code`. */
export function sentenceFor(code: string, details: Details, phase: Phase): string | undefined {
  const refusal = code === "NotSent" ? details["refusal"] : undefined;
  if (typeof refusal === "string" && Object.hasOwn(OWN_REFUSALS, refusal)) return OWN_REFUSALS[refusal];
  const problem = code === "BuildRefused" ? details["problem"] : undefined;
  if (typeof problem === "string" && Object.hasOwn(PERMISSION_PROBLEMS, problem)) return PERMISSION_PROBLEMS[problem];
  return sharedSentenceFor(code, details, phase);
}
