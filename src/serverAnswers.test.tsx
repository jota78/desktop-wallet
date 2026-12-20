// @vitest-environment jsdom
// A server the wallet reads from may be wrong or hostile. Its answers must not take a screen down, show a number no
// asset can have, or keep the wallet asking for ever.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { describeTransaction, unlockText } from "./activityDetail";
import { incomingLockRowsFrom } from "./activityRows";
import { readLock } from "./chainReads";
import type { Network } from "./chainTypes";
import { openHeartwood } from "./heartwoodNetwork";
import { LocksPage } from "./LocksPage";
import { NetworkStatusPanel } from "./NetworkStatusPanel";
import type { DataProps } from "./requestKit";
import type { HeartwoodReader } from "./shared/wallet-ops/heartwood";
import { FUNDED_ADDRESS, INDEXER_BASE, RECORDED, RELAY_BASE, replay } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";
import { UTC_DAY_MS } from "./validatorFigures";
import type { ValidatorReads } from "./validatorReads";
import { countRange, sinceRegistration } from "./validatorTotals";
import { loadWalletData, type WalletData } from "./walletData";
import { WalletErrorBoundary } from "./WalletErrorBoundary";
import { WalletOverview } from "./WalletPages";
import type { AccountOperations } from "./walletOperations";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const OTHER = "tice1a6tx5cs3yja4fnf2tya27kkkrn65f0yy6a3gjq9rxve2y2uvyzzs4j38de";
const ID = "1a".repeat(32);
const RELEASE = { epochUnix: 1_796_956_000, blockTime: 8 };
const FAR_SLOT = 2_000_000_000_000;
const CURRENCY = { symbol: "TNY", decimals: 0, metadata: { asset_id: "ee".repeat(32) } };
const record = (type: string, body: Record<string, unknown>) => ({
  block_identifier: { index: 12, hash: "00".repeat(32) }, timestamp: 1_797_000_000_000,
  transaction: { transaction_identifier: { hash: ID }, operations: [], metadata: { type_name: type, sender: OTHER, fee: "1000", memo: "", body } },
});

test.each([1.5, -1, 19, 30])("a created asset said to have %s decimals never reaches the amount formatter", decimals => {
  const row = describeTransaction(record("ASSET_CREATE", { name: "Gold", symbol: "GLD", decimals, supply: "1000000" }), FUNDED_ADDRESS)!;
  expect(row.lines.find(line => line.label === "Supply")?.value).toBe("1000000 GLD");
});

test("a created asset keeps its 18 decimals", () => {
  const row = describeTransaction(record("ASSET_CREATE", { name: "Gold", symbol: "GLD", decimals: 18, supply: "1500000000000000000" }), FUNDED_ADDRESS)!;
  expect(row.lines.find(line => line.label === "Supply")?.value).toBe("1.5 GLD");
});

test("an unlock slot beyond every date is written as its number", () => {
  expect(unlockText(FAR_SLOT, RELEASE)).toBe(`slot ${FAR_SLOT}`);
  expect(unlockText(0xffff_ffff, RELEASE, "iso" as never)).toMatch(/ UTC$/);
  const row = describeTransaction(record("TIME_LOCK_TRANSFER", { asset_id: "0".repeat(64), entries: [{ recipient: OTHER, amount: "1", unlock_slot: FAR_SLOT }] }), FUNDED_ADDRESS, RELEASE)!;
  expect(row.lines.some(line => line.value.endsWith(`opens slot ${FAR_SLOT}`))).toBe(true);
});

const lockAnswer = (slot: number) => ({ lock: { lock_id: ID, kind: "time-lock", state: "open", unlock_slot: slot } });

test("a lock is refused when its unlock slot does not fit the protocol's 32 bits", async () => {
  const reader = (slot: number) => ({ networkName: "devnet", target: { relay: "r", indexer: "i" }, post: async () => lockAnswer(slot) }) as unknown as HeartwoodReader;
  expect((await readLock(reader(0xffff_ffff), ID)).unlockSlot).toBe(0xffff_ffff);
  await expect(readLock(reader(0x1_0000_0000), ID)).rejects.toThrow();
});

test("the Locks page stays up when a lock names an impossible unlock slot", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const base = testOperationScreen({});
  const wallet = { id: "w1", name: "Devnet wallet", kind: "phrase", address: FUNDED_ADDRESS, createdAt: "" };
  let asked = false;
  const reader = {
    networkName: "devnet", target: { relay: "relay", indexer: "indexer" }, configuration: async () => undefined,
    account: async () => ({ balance: 5n }), assetBalances: async () => [],
    post: async (_base: string, route: string, body: Record<string, unknown>) => {
      if (route === "/network/configuration") return { epoch_unix: RELEASE.epochUnix, seedbed: { assets: true, time_locks: true, htlc: true, swaps: true }, milestone: { blockTime: 8 } };
      if (route === "/account/locks") return { locks: [{ lock_id: ID, kind: "time-lock", role: body["role"], currency: CURRENCY, amount: "5", sender: OTHER, recipient: FUNDED_ADDRESS }], total_count: 1, next_offset: null };
      if (route === "/lock") { asked = true; return lockAnswer(FAR_SLOT); }
      throw new Error(route);
    },
  };
  const operations = {
    ...base.props.operations, read: async <T,>(query: (reader: never) => Promise<T>) => query(reader as never),
    wallet: () => wallet, addressCheck: () => null, peers: () => [{ wallet, open: true }], pin: () => null, profileId: "profile", hrp: () => "tice",
  } as unknown as AccountOperations;
  const props: DataProps = { operations, walletName: "Devnet wallet", onExit: vi.fn(), onActivity: vi.fn(), onChanged: vi.fn(), height: 40n };
  render(<WalletErrorBoundary><LocksPage {...props} /></WalletErrorBoundary>);
  await vi.waitFor(() => expect(asked).toBe(true));
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(screen.queryByText("The wallet screen could not be opened.")).toBeNull();
  expect(screen.getByText("Locks you made")).toBeTruthy();
});

/** An indexer that says `total` blocks for every range it is asked about, and sends none. It gives up after `most` requests. */
function boastful(total: number, most = 2_000) {
  const asked = { calls: 0 };
  const reads = { rewardBlocks: async () => {
    asked.calls += 1;
    if (asked.calls >= most) throw new Error("still asking");
    return { blocks: [], total, stamp: { height: 1, timeMs: 0 } };
  } } as unknown as ValidatorReads;
  return { reads, asked };
}

test("a day that holds too many blocks however it is cut is refused, not cut for ever", async () => {
  const { reads, asked } = boastful(901);
  await expect(countRange(reads, "v", 0, UTC_DAY_MS - 1)).rejects.toThrow(/more blocks than/);
  expect(asked.calls).toBeLessThan(20);
});

test("a range too short for its stated blocks is refused before its pages are read", async () => {
  const { reads, asked } = boastful(100_000);
  await expect(countRange(reads, "v", 1_000, 1_000)).rejects.toThrow(/more blocks than/);
  expect(asked.calls).toBe(1);
});

test("a count that was stopped asks nothing more", async () => {
  const { reads, asked } = boastful(901);
  await expect(countRange(reads, "v", 0, UTC_DAY_MS - 1, () => asked.calls >= 1)).rejects.toThrow("stopped");
  expect(asked.calls).toBe(1);
});

/** A relay that says it holds a million locks and answers every offset with the same one, which the account sent itself. */
function endless(next: (offset: number) => number | null) {
  const asked = { calls: 0 };
  const reader = { networkName: "devnet", target: { relay: "r", indexer: "i" }, post: async (_base: unknown, route: string, body: Record<string, unknown>) => {
    if (route !== "/account/locks") throw new Error(route);
    asked.calls += 1;
    if (asked.calls >= 2_000) throw new Error("still asking");
    return { locks: [{ lock_id: ID, kind: "time-lock", role: "recipient", currency: CURRENCY, amount: "5", sender: FUNDED_ADDRESS, recipient: FUNDED_ADDRESS }], total_count: 1_000_000, next_offset: next(Number(body["offset"])) };
  } } as unknown as HeartwoodReader;
  return { reader, asked };
}

test.each([["no further page", () => null], ["always a further page", (offset: number) => offset + 1]] as const)("Activity stops looking for incoming locks when a relay overstates them (%s)", async (_name, next) => {
  const { reader, asked } = endless(next);
  expect(await incomingLockRowsFrom(reader, FUNDED_ADDRESS)).toEqual([]);
  expect(asked.calls).toBeLessThan(100);
});

const opened = async (overrides: Parameters<typeof replay>[0]) => (await openHeartwood({ relay: RELAY_BASE, indexer: INDEXER_BASE }, replay(overrides).post)).net;
const MAX = (1n << 128n) - 1n;
const ROOT_CURRENCY = RECORDED.balance.balances[0]!.currency;
const balanceOf = (...values: string[]) => ({ ...RECORDED.balance, balances: values.map(value => ({ value, currency: ROOT_CURRENCY })) });
const refs = ["one", "two"].map(id => ({ id, name: id, address: FUNDED_ADDRESS }));
const overview = (net: Network, data: WalletData) => render(<WalletErrorBoundary>
  <WalletOverview net={net} data={data} selectedWalletId="one" onSelectWallet={vi.fn()} onOpenWallet={vi.fn()} onWallets={vi.fn()} onGovernance={vi.fn()} hideBalances={false} />
</WalletErrorBoundary>);

test("a balance no account can hold is refused where it is read", async () => {
  const net = await opened({ "/account/balance": balanceOf("9".repeat(40)) });
  await expect(loadWalletData(net, refs)).rejects.toThrow();
  const largest = await opened({ "/account/balance": balanceOf(String(MAX)) });
  expect((await loadWalletData(largest, refs)).wallets[0]!.balance).toBe(MAX);
});

test("the overview stays up when balances that each fit add up to more than an amount can be", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const net = await opened({ "/account/balance": balanceOf(String(MAX)) });
  overview(net, await loadWalletData(net, refs));
  expect(screen.queryByText("The wallet screen could not be opened.")).toBeNull();
  expect(screen.getAllByText(/^over 340,282,366,/).length).toBeGreaterThan(0);
});

test("the network panel stays up when a block is dated beyond every date", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const late = JSON.parse(JSON.stringify(RECORDED.blocks)) as { blocks: { timestamp: number }[] };
  for (const block of late.blocks) block.timestamp = 8_640_000_000_000_001;
  const net = await opened({ "/search/blocks": late });
  render(<WalletErrorBoundary><NetworkStatusPanel net={net} height={1n} /></WalletErrorBoundary>);
  await vi.waitFor(() => expect(document.querySelector(".block-list li, .load-failure")).not.toBeNull());
  expect(screen.queryByText("The wallet screen could not be opened.")).toBeNull();
  expect(document.querySelectorAll(".block-list time")).toHaveLength(0);
});

test("the days since registration are counted, not listed, however far apart a server says they are", () => {
  const total = { dayStart: 0, received: 7n, reward: 7n, fees: 0n, blocks: 1 };
  const from = performance.now();
  const since = sinceRegistration(new Map([[0, total]]), 10_000_000 * UTC_DAY_MS, 0);
  expect(performance.now() - from).toBeLessThan(500);
  expect(since).toEqual({ received: 7n, days: 10_000_001, counted: 1, complete: false });
  expect(sinceRegistration(new Map([[0, total]]), UTC_DAY_MS - 1, 5)).toEqual({ received: 7n, days: 1, counted: 1, complete: true });
});
