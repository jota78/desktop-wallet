type Named = { readonly id: string; readonly name: string };
const plain = (name: string) => name.trim().toLowerCase();

/**
 * A wallet's name as the lists and pickers show it. Wallets that share a name are numbered in the order of
 * the profile, so they can be told apart also in privacy mode, which shows no amount and no address.
 */
export function listedName(wallet: Named, wallets: readonly Named[]): string {
  const same = wallets.filter(other => plain(other.name) === plain(wallet.name));
  return same.length > 1 ? `${wallet.name.trim()} (${same.findIndex(other => other.id === wallet.id) + 1})` : wallet.name;
}

/** The name offered to a new wallet: "Main wallet", or the first of "Main wallet 2", "Main wallet 3" ... that is free. */
export function freeWalletName(names: readonly string[]): string {
  const taken = new Set(names.map(plain));
  let name = "Main wallet";
  for (let next = 2; taken.has(plain(name)); next++) name = `Main wallet ${next}`;
  return name;
}
