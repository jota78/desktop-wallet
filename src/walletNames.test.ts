import { expect, test } from "vitest";
import { freeWalletName, listedName } from "./walletNames";

const listed = (...names: string[]) => {
  const wallets = names.map((name, index) => ({ id: String(index), name }));
  return wallets.map(wallet => listedName(wallet, wallets));
};

test("wallets that share a name are numbered in their order, whatever its letter case; the others keep their name", () => {
  expect(listed("Main wallet", "Savings", "main wallet ")).toEqual(["Main wallet (1)", "Savings", "main wallet (2)"]);
  expect(listed("Main wallet", "Main wallet 2")).toEqual(["Main wallet", "Main wallet 2"]);
});

test.each([
  [[], "Main wallet"],
  [["Savings"], "Main wallet"],
  [["Main wallet"], "Main wallet 2"],
  [["main wallet ", "Main wallet 2"], "Main wallet 3"],
  [["Main wallet", "Main wallet 3"], "Main wallet 2"],
])("beside wallets named %j a new wallet is offered the name %s", (names, offered) => {
  expect(freeWalletName(names)).toBe(offered);
});
