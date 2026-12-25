// @vitest-environment jsdom
// A wallet that still has its previous password (skipped in "Upgrade profile", which says "update it the next time you
// sign"): every screen that signs must have a field for it. The real components; only the native call is a stand-in.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PortalSignIn } from "./PortalSignIn";
import { SwapConnect } from "./SwapConnect";
import { SwapPage } from "./SwapPage";
import { ValidatorActions, type ValidatorActionsProps } from "./ValidatorActions";
import { BurnAsset } from "./AssetTools";
import * as keys from "./pqKeys";
import { PqError } from "./pqKeys";
import { SWAP_ORIGIN, SWAP_TESTNET, SwapSession } from "./swapProtocol";
import * as receipts from "./swapReceipt";
import * as trades from "./swapTrade";
import { testOperationScreen } from "./test/operationScreen";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import type { AccountOperations } from "./walletOperations";

vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const OLD = "the old wallet password";
const GOLD = { id: "a".repeat(64), symbol: "GOLD", decimals: 2, balance: 1205n };
const held = { handle: 3, publicKey: "ab".repeat(1952), address: FUNDED_ADDRESS };

/** The wallet's own operations; `unlock` answers as walletOperations.ts does with the native code of a wallet that has its previous password. */
function legacyWallet() {
  let open = false;
  const base = testOperationScreen({ kind: "burn", operation: { asset: GOLD.id, amount: "50" } });
  const unlock = vi.fn(async (_: () => boolean, old?: string) => {
    if (old === undefined) throw new PqError("LegacyWalletPasswordRequired", "This wallet still uses its previous wallet password. Enter it once to update it to your profile password.");
    if (old !== OLD) throw new PqError("WrongPassword", "That password did not unlock this wallet.");
    open = true;
  });
  vi.spyOn(keys, "pqKeyFor").mockImplementation(() => open ? held : undefined);
  const wallet = { id: "w1", name: "Old wallet", kind: "phrase", address: FUNDED_ADDRESS, createdAt: "" };
  const reader = { account: async () => ({ balance: 10n ** 21n }), assetBalances: async () => [GOLD], status: async () => { throw new Error("no node"); } };
  const operations = {
    ...base.props.operations, unlock, isUnlocked: () => open, wallet: () => wallet, requireIdentity: vi.fn(), ticker: "tROOT", profileId: "profile", hrp: () => "tice",
    platform: { command: async (name: string, args: Record<string, unknown>) => base.command(name, args), lockSettled: vi.fn() },
    read: async (query: (reader: never) => Promise<unknown>) => query(reader as never), peers: () => [{ wallet, open }],
    pin: () => ({ chainId: "17668", genesisHash: SWAP_TESTNET.genesisHash }),
    identity: async () => ({ name: "alder", vote: [], validator: true, nonce: 3n }), balance: async () => 10n ** 21n, signingKey: vi.fn(async () => 2),
    validatorSession: () => ({ view: { stage: "details", busy: false, kept: false, files: null, review: null, sent: null, error: "", unknown: false, refusal: null, status: "" },
      subscribe: () => () => {}, close: async () => {}, prepareResignation, prepareRegistration: vi.fn() }),
  } as unknown as AccountOperations;
  const props = { operations, walletName: "Old wallet", onExit: vi.fn(), onActivity: vi.fn(), onChanged: vi.fn(), height: 40n };
  return { operations, props, unlock };
}
const prepareResignation = vi.fn(async () => {});

async function givePassword(button: string, unlock: ReturnType<typeof legacyWallet>["unlock"]) {
  const field = await screen.findByLabelText(/Previous password of Old wallet/) as HTMLInputElement;
  expect(field.type).toBe("password");
  // a wrong one is answered and can be typed again
  fireEvent.change(field, { target: { value: "not it" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: button })); });
  await waitFor(() => expect(unlock).toHaveBeenLastCalledWith(expect.any(Function), "not it"));
  const again = await screen.findByLabelText(/Previous password of Old wallet/) as HTMLInputElement;
  expect(again.value).toBe("");
  fireEvent.change(again, { target: { value: OLD } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: button })); });
  await waitFor(() => expect(unlock).toHaveBeenLastCalledWith(expect.any(Function), OLD));
}

test("burning an asset (the field of WalletOperationFlow)", async () => {
  const { props, unlock } = legacyWallet();
  render(<BurnAsset {...props} asset={GOLD} />);
  fireEvent.change(screen.getByLabelText("Amount in GOLD"), { target: { value: "0.5" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Review transaction" })); });
  await givePassword("Review transaction", unlock);
});

test("a validator's resignation", async () => {
  const { operations, props, unlock } = legacyWallet();
  render(<ValidatorActions {...{ ...props, operations, address: FUNDED_ADDRESS, canSign: true, status: "active", takenNames: new Set(), balance: 10n ** 21n, onVote: vi.fn() } as unknown as ValidatorActionsProps} />);
  fireEvent.click(await screen.findByRole("button", { name: "Resign as a validator for now" }));
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Review transaction" })); });
  await givePassword("Review transaction", unlock);
  await waitFor(() => expect(prepareResignation).toHaveBeenCalledWith("temporary"));
});

test("the sign-in to the validator portal", async () => {
  const { operations, unlock } = legacyWallet();
  render(<PortalSignIn operations={operations} onExit={vi.fn()} />);
  await givePassword("Open the wallet", unlock);
  expect((await screen.findByLabelText("Public key") as HTMLTextAreaElement).value).toBe(held.publicKey);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("making a swap offer", async () => {
  const { props, unlock } = legacyWallet();
  render(<SwapPage {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Make an offer" }));
  fireEvent.change(await screen.findByLabelText(/^Amount you give/), { target: { value: "1" } });
  await waitFor(() => expect(screen.getByRole("option", { name: /GOLD/ })).toBeTruthy()).catch(() => {});
  fireEvent.change(screen.getByLabelText("You want"), { target: { value: GOLD.id } });
  fireEvent.change(screen.getByLabelText(/^Amount you want/), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Expiry block"), { target: { value: "90" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Review the offer" })); });
  await givePassword("Review the offer", unlock);
});

test("a request of swap.iceroot.com: the one-use link is kept until the wallet is open", async () => {
  const { props, unlock } = legacyWallet();
  vi.spyOn(receipts, "loadReceipt").mockResolvedValue(null);
  vi.spyOn(SwapSession.prototype, "disconnect").mockImplementation(() => {});
  vi.spyOn(SwapSession.prototype, "cancel").mockImplementation(() => {});
  vi.spyOn(SwapSession.prototype, "connected", "get").mockReturnValue(false);
  const request = { version: 1, kind: "desktop", origin: SWAP_ORIGIN, ...SWAP_TESTNET, sessionId: "f".repeat(64), requestId: "1".repeat(64), digest: "2".repeat(64),
    expiresAt: Date.now() + 100_000, method: "connectSwap", account: null, payload: {} } as const;
  const opened = vi.spyOn(SwapSession.prototype, "open").mockResolvedValue(request);
  vi.spyOn(trades, "prepareSwap").mockResolvedValue({ review: { account: FUNDED_ADDRESS, accountKey: null }, dispose: async () => {} });
  render(<SwapConnect {...props} />);
  const link = SWAP_ORIGIN + "/wallet/desktop#v1." + "1".repeat(64) + "." + "5".repeat(64);
  fireEvent.change(screen.getByLabelText("Desktop link"), { target: { value: link } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Review request" })); });
  expect(opened).not.toHaveBeenCalled();
  await givePassword("Review request", unlock);
  await screen.findByRole("heading", { name: "Review · Connect" });
  expect(opened).toHaveBeenCalledWith(link, FUNDED_ADDRESS);
});
