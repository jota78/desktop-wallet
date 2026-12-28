import type { WalletReference } from "./storage";

/**
 * Why a created or imported wallet with `address` cannot be added to a profile that has `wallets`, or null when it can.
 * A tracked address has no key, so the person who imports its phrase needs to know what to delete first.
 * Both sentences say "already": that is how CreateWallet knows the refusal is final and lets go of the sealed wallet.
 */
export function addressTaken(wallets: readonly Pick<WalletReference, "address" | "kind" | "name">[], address: string | undefined): string | null {
  const same = wallets.filter(wallet => wallet.address === address);
  if (!same.length) return null;
  return same.every(wallet => wallet.kind === "watch")
    ? `This profile already tracks this address as ${same[0].name}. Delete that tracked wallet, then import the recovery phrase again.`
    : "This address is already a wallet of this profile.";
}
