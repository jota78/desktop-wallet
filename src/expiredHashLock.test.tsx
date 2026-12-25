// @vitest-environment jsdom
// A hash lock past its expiry cannot be claimed: the lock list, the claim page and the check before signing say so.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { htlcClaimRequest } from "./assetOps";
import { LocksPage } from "./LocksPage";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";
import type { AccountOperations } from "./walletOperations";
import type { DataProps } from "./requestKit";

vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn(),
}));

afterEach(cleanup);

const GOLD = { id: "a".repeat(64), symbol: "GOLD", decimals: 2, balance: 1205n };
const LOCK = "1b".repeat(32);
const SECRET = "c".repeat(64);
const ROOT_BALANCE = 5_000_000_000_000_000_000n;

function account(details: Record<string, unknown>) {
  const base = testOperationScreen(details);
  const wallet = { id: "w1", name: "Devnet wallet", kind: "phrase", address: FUNDED_ADDRESS, createdAt: "" };
  const operations = {
    ...base.props.operations,
    platform: { command: async <T,>(name: string, args: Record<string, unknown>) => await base.command(name, args) as T, lockSettled: vi.fn() },
    wallet: () => wallet,
    addressCheck: (text: string) => text.startsWith("tice1") ? null : "That address is not valid.",
    peers: () => [{ wallet, open: true }],
    unlockPeer: vi.fn(), dropSigner: vi.fn(async () => undefined), makeSigner: vi.fn(), signingKey: vi.fn(async () => 2), pin: () => null, profileId: "profile", hrp: () => "tice",
  } as unknown as AccountOperations;
  const props: DataProps = { operations, walletName: "Devnet wallet", onExit: vi.fn(), onActivity: vi.fn(), onChanged: vi.fn(), height: 40n };
  return { props, command: base.command };
}

const wireLock = (over: Record<string, unknown>) => ({
  lock_id: LOCK, kind: "time-lock", role: "recipient", sender: "tice1sender", recipient: FUNDED_ADDRESS, amount: "500",
  currency: { symbol: "GOLD", decimals: 2, metadata: { asset_id: GOLD.id } }, claimable_now: false, ...over,
});

function lockReader(locks: Record<string, unknown>[], detail: Record<string, unknown> = {}) {
  const relay = { epoch_unix: 1_700_000_000, seedbed: { assets: true, time_locks: true, htlc: true, swaps: true }, milestone: { blockTime: 8 } };
  return {
    networkName: "devnet", target: { relay: "relay", indexer: "indexer" }, configuration: async () => undefined,
    status: async () => ({ height: 40, hash: "b".repeat(64), timestampMs: 1_700_000_000_000, synced: true, chainId: 27668, genesisHash: "a".repeat(64), finalizedHeight: 40 }),
    account: async () => ({ balance: ROOT_BALANCE }), assetBalances: async () => [GOLD],
    post: async (_base: string, route: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
      if (route === "/network/configuration") return relay;
      if (route === "/account/locks") return { locks: locks.filter(lock => lock["role"] === body["role"]) };
      if (route === "/lock") return { lock: { lock_id: LOCK, kind: "htlc", state: "open", ...detail } };
      throw new Error(route);
    },
  };
}

function lockPage(details: Record<string, unknown>, locks: Record<string, unknown>[], detail: Record<string, unknown> = {}) {
  const made = account(details);
  const reader = lockReader(locks, detail);
  vi.spyOn(made.props.operations, "read").mockImplementation((async (query: (reader: never) => Promise<unknown>) => query(reader as never)) as never);
  const view = render(<LocksPage {...made.props} />);
  return { ...made, reader, view };
}

const claimButton = () => screen.findByRole<HTMLButtonElement>("button", { name: `Claim hash lock ${LOCK.slice(0, 8)}` });

test("the list does not offer the claim of a hash lock that can no longer be claimed", async () => {
  lockPage({ kind: "htlc-claim", operation: { asset: GOLD.id, lockId: LOCK, secret: SECRET } }, [wireLock({ kind: "htlc", claimable_now: false })], { expiry_height: 30, expiry_final: true });
  expect((await claimButton()).disabled).toBe(true);
  expect(screen.getByText(/expired, so it can no longer be claimed/)).toBeTruthy();
});

test("the claim page of a lock that expired meanwhile does not offer the review", async () => {
  lockPage({ kind: "htlc-claim", operation: { asset: GOLD.id, lockId: LOCK, secret: SECRET } }, [wireLock({ kind: "htlc", claimable_now: true })], { expiry_height: 30, expiry_final: true });
  fireEvent.click(await claimButton());
  fireEvent.change(await screen.findByLabelText("Secret"), { target: { value: SECRET } });
  expect(await screen.findByText("This hash lock has expired, so it can no longer be claimed.")).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Review transaction" }).disabled).toBe(true);
});

test("an open hash lock is offered and can be reviewed", async () => {
  lockPage({ kind: "htlc-claim", operation: { asset: GOLD.id, lockId: LOCK, secret: SECRET } }, [wireLock({ kind: "htlc", claimable_now: true })], { expiry_height: 30, expiry_final: false });
  fireEvent.click(await claimButton());
  fireEvent.change(await screen.findByLabelText("Secret"), { target: { value: SECRET } });
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Review transaction" }).disabled).toBe(false));
});

test("the check before signing refuses an expired hash lock and takes an open one", async () => {
  const claim = htlcClaimRequest({ command: vi.fn(), lockSettled: vi.fn() } as never, GOLD, LOCK, SECRET, "");
  await expect(claim.precheck!(lockReader([], { state: "open", expiry_height: 30, expiry_final: true }) as never, FUNDED_ADDRESS)).rejects.toThrow(/expired/);
  await expect(claim.precheck!(lockReader([], { state: "open", expiry_height: 30, expiry_final: false }) as never, FUNDED_ADDRESS)).resolves.toBeUndefined();
});

test("a lock that is read slower than the blocks come still shows until when it can be claimed", async () => {
  const { props, reader, view } = lockPage({ kind: "htlc-claim", operation: { asset: GOLD.id, lockId: LOCK, secret: SECRET } }, [wireLock({ kind: "htlc", claimable_now: true })], { expiry_height: 90, expiry_final: false });
  const button = await claimButton();
  const answers: (() => void)[] = [];
  const post = reader.post;
  reader.post = async (base, route, body) => {
    if (route === "/lock") await new Promise<void>(done => answers.push(done));
    return post(base, route, body);
  };
  fireEvent.click(button);
  await waitFor(() => expect(answers).toHaveLength(1));
  view.rerender(<LocksPage {...props} height={41n} />);
  answers[0]();
  expect(await screen.findByText(/Claim before block/)).toBeTruthy();
  await waitFor(() => expect(answers).toHaveLength(2));
});
