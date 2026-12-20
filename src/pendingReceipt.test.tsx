// @vitest-environment jsdom
// #177 made the Send receipt conditional while the transaction waits for a block. The other screens that sign a
// transaction (burn, vote, names, locks, keys, asset tools) share WalletOperationFlow, whose receipt must say the same.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BurnAsset } from "./AssetTools";
import { BurnPage } from "./BurnPage";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";
import type { AccountOperations } from "./walletOperations";
import type { DataProps } from "./requestKit";

vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn(),
}));

afterEach(cleanup);

const WAITING = "Sent to the network. Waiting for a block to include it.";

test("burning the coin: while the transaction waits for a block, the receipt says the coins leave if it is included", async () => {
  const { props } = testOperationScreen({ kind: "burn", operation: { amount: "1000000000000000000" }, memo: "" }, "testnet");
  render(<BurnPage {...props} />);
  fireEvent.change(screen.getByLabelText("Amount in tROOT"), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign and send" }));
  const receipt = (await screen.findByText(/Sent to the network|included in block|final/i, { selector: "h3" })).parentElement as HTMLElement;
  const heading = receipt.querySelector("h3")?.textContent ?? "";
  const sentence = receipt.querySelector("p")?.textContent ?? "";
  expect(heading).toBe(WAITING);
  expect(sentence).toBe("If included, 1.000000000000001 tROOT will leave the account, fee included.");
});

const GOLD = { id: "a".repeat(64), symbol: "GOLD", decimals: 2, balance: 1205n };

test("burning an asset: while the transaction waits for a block, the receipt says the amount is burned if it is included", async () => {
  const base = testOperationScreen({ kind: "burn", operation: { asset: GOLD.id, amount: "50" } });
  const reader = { account: async () => ({ balance: 5_000_000_000_000_000_000n }), assetBalances: async () => [GOLD] };
  const wallet = { id: "w1", name: "Devnet wallet", kind: "phrase", address: FUNDED_ADDRESS, createdAt: "" };
  const operations = {
    ...base.props.operations,
    platform: { command: async <T,>(name: string, args: Record<string, unknown>) => await base.command(name, args) as T, lockSettled: vi.fn() },
    read: async <T,>(query: (reader: never) => Promise<T>) => query(reader as never),
    wallet: () => wallet,
    addressCheck: (text: string) => text.startsWith("tice1") ? null : "That address is not valid.",
    peers: () => [{ wallet, open: true }],
    unlockPeer: vi.fn(), dropSigner: vi.fn(async () => undefined), makeSigner: vi.fn(), signingKey: vi.fn(async () => 2), pin: () => null, profileId: "profile", hrp: () => "tice",
  } as unknown as AccountOperations;
  const props: DataProps = { operations, walletName: "Devnet wallet", onExit: vi.fn(), onActivity: vi.fn(), onChanged: vi.fn(), height: 40n };
  render(<BurnAsset {...props} asset={GOLD} />);
  fireEvent.change(screen.getByLabelText("Amount in GOLD"), { target: { value: "0.5" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign and send" }));
  const receipt = (await screen.findByText(/^[0-9a-f]{64}$/)).closest("[role=status]") as HTMLElement;
  const heading = receipt.querySelector("h3")?.textContent ?? "";
  const sentence = receipt.querySelector("p")?.textContent ?? "";
  expect(heading).toBe(WAITING);
  expect(sentence).toBe("If included, 0.5 GOLD will be burned. Network fee: 0.000000000000001 ROOT.");
});
