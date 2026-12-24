// @vitest-environment jsdom
// A claimed or refunded lock pays the account that signed the claim: Activity lists it under Received, as the transfer it completes.
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describeTransaction } from "./activityDetail";
import { readHistory } from "./heartwood";
import type { WalletReference } from "./storage";
import { WalletActivity } from "./WalletPages";
import { loadWalletData } from "./walletData";
import recorded from "./test/devnet-validator-history-with-block-credits.json";
import { recordedNetwork } from "./test/replay";

afterEach(cleanup);

const OWN = "tice1zrldj8fv3s6sfxzysp5v25rnnryv2u5hcug49zs727x2wknhth4sffgwhu";
const OTHER = "tice1xrrcjmrhxnpuf7c6sxm3g6p8gj87kfufdz22gu4ln36fefxdrmwq2cpjpk";
const LOCK = "ab".repeat(32);
const COIN = { symbol: "ROOT", decimals: 18, metadata: { asset_id: "0".repeat(64) } };
const transfer = recorded.transactions.find(item => (item.transaction.metadata as { kind: string }).kind === "transaction")!;

/** A transaction of `sender` that credits each of `credits` 5 ROOT. */
function record(type: string, credits: readonly string[], sender = OWN, digit = "a") {
  const copy = JSON.parse(JSON.stringify(transfer)) as typeof transfer;
  Object.assign(copy.transaction.transaction_identifier, { hash: digit.repeat(64) });
  Object.assign(copy.transaction.metadata, { type_name: type, sender, body: type === "TIME_LOCK_CLAIM" ? { asset_id: "0".repeat(64), lock_ids: credits.map(() => LOCK) } : type === "VOTE" ? { votes: [] } : { asset_id: "0".repeat(64), lock_id: LOCK } });
  const operation = (index: number, kind: string, address: string, value: string) => ({ operation_identifier: { index }, type: kind, status: "SUCCESS", account: { address }, amount: { value, currency: COIN }, metadata: {} });
  Object.assign(copy.transaction, { operations: [operation(0, "FEE", sender, "-1000"), ...credits.map((address, index) => operation(index + 1, type, address, "5000000000000000000"))] });
  return copy;
}

test.each([
  ["TIME_LOCK_CLAIM", [OWN], OWN, "received"],
  ["TIME_LOCK_CLAIM", [OWN, OTHER], OWN, "received"],
  ["HTLC_CLAIM", [OWN], OWN, "received"],
  ["HTLC_REFUND", [OWN], OWN, "received"],
  // Anyone may send a claim (assets.md 10): one that pays somebody else is only sent.
  ["TIME_LOCK_CLAIM", [OTHER], OWN, "sent"],
  ["HTLC_CLAIM", [OTHER], OWN, "sent"],
  ["TIME_LOCK_CLAIM", [OWN], OTHER, "received"],
  ["VOTE", [], OWN, "sent"],
] as const)("both readers of the history: %s that credits %j, sent by %s, is %s", (type, credits, sender, direction) => {
  const found = record(type, credits, sender);
  expect(readHistory({ transactions: [found] }, OWN)).toMatchObject({ skipped: 0, entries: [{ direction }] });
  expect(describeTransaction(found, OWN)?.direction).toBe(direction);
});

test("the Received tab lists a lock the wallet claimed, and the Sent tab does not", async () => {
  const answer = { ...recorded, transactions: [record("TIME_LOCK_CLAIM", [OWN], OWN, "a"), record("VOTE", [], OWN, "b"), record("HTLC_REFUND", [OWN], OWN, "c")] };
  const { net } = await recordedNetwork({ overrides: { "/search/transactions": answer } });
  const wallet: WalletReference = { id: "wallet", name: "Main", kind: "watch", address: OWN, createdAt: "2026-01-01" };
  const { container } = render(<WalletActivity net={net} data={await loadWalletData(net, [wallet])} selectedWalletId="wallet" onSelectWallet={() => {}} />);
  await screen.findAllByText(/confirmed in block \d+/);
  const kinds = () => [...container.querySelectorAll(".wt-kind")].map(row => row.textContent);
  fireEvent.click(screen.getByRole("button", { name: "Received" }));
  expect(kinds()).toEqual(["Time lock claimed · Received", "Hash lock refunded · Received"]);
  fireEvent.click(screen.getByRole("button", { name: "Sent" }));
  expect(kinds()).toEqual(["Vote · Sent"]);
});
