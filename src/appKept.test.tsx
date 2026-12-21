// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Network } from "./chainTypes";
import { WrongPasswordOrCorrupt } from "./test/chainErrors";
import { nextPhrase } from "./test/phrases";
import { keyOf } from "./test/addresses";
import { KEYSTORE, KEYSTORE_PHRASE } from "./test/keystore";
import { testOperationScreen } from "./test/operationScreen";
import App from "./App";
import { lockAll } from "./keys";
import type { NetworkSetting } from "./network";
import { PqError } from "./pqKeys";
import { recordedAddresses, recordedNetwork } from "./test/replay";
import { TEST_PASSWORD, testVault, unlockFromChooser } from "./test/vaultHarness";

// The profiles of these tests are saved on a network of the current API, where the wallet signs with post-quantum
// keys. The network the app reads is still the recorded devnet.
const PQ_NETWORK: NetworkSetting = { kind: "custom", relay: "http://127.0.0.1:27669/api" };

// The plugin's side of key making, as a recording fake: the screens of these tests ask it for phrases and seal
// by number under the unlocked profile vault. The real commands are tested natively and in the screens' own tests.
const native = vi.hoisted(() => ({ next: 1, held: new Map<number, string>(), sealed: [] as string[], lockFails: false, shows: 0 }));
vi.mock("./pqKeys", async original => {
  const real = await original<typeof import("./pqKeys")>();
  return {
    ...real,
    // The plugin's lock: it confirms, unless a test makes it fail, as pqKeys.ts reports a lock it could not confirm.
    lockSettled: async () => { if (native.lockFails) throw new real.PqError("LockFailed", "The wallet could not confirm that its keys were wiped. Close and reopen the app before signing."); },
    newPhrase: async () => { const words = nextPhrase(); const phrase = native.next++; native.held.set(phrase, words); return { phrase, words }; },
    discardPhrase: async (phrase: number) => { native.held.delete(phrase); },
    phraseProblem: async (text: string) => (text.trim().split(/\s+/).length === 24 ? null : "Use your 18, 21 or 24 word recovery phrase. Shorter phrases are not accepted.")
  };
});

// The network step of a new profile reads a node before it confirms; here it confirms the test network at once.
vi.mock("./NetworkPicker", async original => ({
  ...await original<typeof import("./NetworkPicker")>(),
  NetworkPicker: ({ confirmLabel, onConfirm }: { confirmLabel: string; onConfirm: (picked: { kind: "custom"; relay: string }, look: null) => void }) =>
    <button className="button button-primary" type="button" onClick={() => void onConfirm({ kind: "custom", relay: "http://127.0.0.1:27669/api" }, null)}>{confirmLabel}</button>
}));

// The app opens its network with openNetwork and keeps its encrypted vaults in profileVault.ts; both are
// replaced here: the network by the recorded devnet, the vaults by the in-memory harness.
const system = vi.hoisted(() => ({ configure: vi.fn<(_enabled: boolean, _onLock: () => void) => Promise<void>>().mockResolvedValue(undefined) }));
vi.mock("./systemLock", () => ({ configureSystemLock: system.configure }));
const mocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("./network", async original => ({ ...await original<typeof import("./network")>(), openNetwork: mocks.open }));
vi.mock("./profileVault", async original => {
  const { testVault: harness } = await import("./test/vaultHarness");
  return harness.asModule(await original<typeof import("./profileVault")>());
});
// Keystore files are replaced too, so each test can see which were written or removed, and when.
const stores = vi.hoisted(() => ({ save: vi.fn(), load: vi.fn(), remove: vi.fn(), removeProfile: vi.fn(), removeAll: vi.fn() }));
// Whether keystores outlive the page, as in the desktop app (keystores.ts, `keystoresPersist`): off
// unless a test turns it on. Kept apart from `stores`, whose members all resolve to a promise.
const persist = vi.hoisted(() => ({ on: false }));
vi.mock("./keystores", async original => ({ ...await original<typeof import("./keystores")>(), saveKeystore: stores.save, loadKeystore: stores.load, removeKeystore: stores.remove, removeProfileKeystores: stores.removeProfile, removeAllKeystores: stores.removeAll, keystoresPersist: () => persist.on }));

// The wallet's operations (the plugin's side of signing) are the real ones, unless a test hands the app its own:
// the validator registration is driven through the app's real wiring over a recording plugin.
const operationsOf = vi.hoisted(() => ({ fake: null as null | (() => unknown) }));
vi.mock("./walletOperations", async original => {
  const real = await original<typeof import("./walletOperations")>();
  return { ...real, walletOperations: (...args: Parameters<typeof real.walletOperations>) => (operationsOf.fake ? operationsOf.fake() : real.walletOperations(...args)) as ReturnType<typeof real.walletOperations> };
});

function wireNativeVaultHelpers() {
  testVault.mocks.sealNew.mockImplementation(async (_profile: string, _walletId: string, phrase: number) => {
    const words = native.held.get(phrase);
    if (words === undefined) throw new Error("the plugin holds no such phrase");
    native.held.delete(phrase);
    native.sealed.push(words);
    return { address: `tice1qnew${native.sealed.length}`, publicKey: "ab".repeat(8) };
  });
  testVault.mocks.sealTyped.mockImplementation(async (_profile: string, _walletId: string, phrase: string) => {
    native.sealed.push(phrase.trim());
    return { address: `tice1qnew${native.sealed.length}`, publicKey: "ab".repeat(8) };
  });
  testVault.mocks.revealPhrase.mockImplementation(async (_profile: string, walletId: string, password: string, place: { index: number; address: string }) => {
    native.shows += 1;
    if (password !== TEST_PASSWORD) throw new PqError("WrongPassword", "That password did not unlock this profile.");
    const stored = await stores.load(_profile, walletId);
    if (!stored) throw new PqError("KeystoreMissing", "The saved keystore file for this wallet could not be found.");
    if (stored !== KEYSTORE) throw new WrongPasswordOrCorrupt();
    if (keyOf(KEYSTORE_PHRASE, place.index).address !== place.address) throw new Error("This keystore belongs to another wallet.");
    return KEYSTORE_PHRASE.split(" ");
  });
}

let net: Network;
beforeEach(async () => {
  testVault.reset();
  wireNativeVaultHelpers();
  native.next = 1; native.held = new Map(); native.sealed = []; native.shows = 0;
  ({ net } = await recordedNetwork());
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const [address] = recordedAddresses();
  testVault.seed({ theme: "dark", userProfiles: [{ id: "profile", name: "Test profile", createdAt: "2026-01-01", network: PQ_NETWORK, currency: "USD", hideBalances: false, selectedWalletId: "wallet", wallets: [{ id: "wallet", name: "Watched", kind: "watch", address, createdAt: "2026-01-01" }], contacts: [] }] });
  for (const store of Object.values(stores)) store.mockResolvedValue(undefined);
  stores.load.mockResolvedValue(null);
});
afterEach(() => { operationsOf.fake = null; cleanup(); testVault.reset(); vi.unstubAllEnvs(); vi.clearAllMocks(); vi.unstubAllGlobals(); persist.on = false; lockAll(); });

// What the app keeps, and for how long: the note of an unanswered send, the asset that was managed, the Send form.
import { holdUnresolved, unresolvedSend, forgetUnresolved } from "./shared/wallet-ops/transferSession";
const ASSET = "cd".repeat(32);
vi.mock("./activityRows", async original => {
  const real = await original<typeof import("./activityRows")>();
  const { historyOf } = await import("./walletData");
  return { ...real, incomingLockRows: async () => [], activityRowsOf: async (on: Network, address: string, page: number) => {
    const history = await historyOf(on, address, page);
    return new Map(history.records.map(record => [record.id, { id: record.id, height: 1, type: "ASSET_CREATE", sender: record.sender, fee: 0n, memo: "", finalized: true, headline: "Created an asset", direction: "sent", lines: [], assetId: ASSET }]));
  } };
});

function seedHeldWallet() {
  const [held, tracked] = recordedAddresses();
  testVault.seed({ theme: "dark", userProfiles: [{ id: "profile", name: "Test profile", createdAt: "2026-01-01", network: PQ_NETWORK, currency: "USD", hideBalances: false, selectedWalletId: "held", wallets: [{ id: "held", name: "Main", kind: "phrase", address: held, index: 0, createdAt: "2026-01-01" }, { id: "tracked", name: "Tracked", kind: "watch", address: tracked, createdAt: "2026-01-01" }], contacts: [] }] });
}
async function openMainWallet() {
  const nav = within(await screen.findByRole("navigation", { name: "Main navigation" }));
  fireEvent.click(nav.getByRole("button", { name: "Wallets" }));
  fireEvent.click((await screen.findByText("Main", { selector: ".wallet-card strong" })).closest("button")!);
  const heading = await screen.findByRole("heading", { name: "Main", level: 2 });
  return within(heading.closest<HTMLElement>(".wallet-detail-shell")!);
}
const mainContent = () => document.querySelector<HTMLElement>("main.content")!;

for (const viaManage of [false, true]) test(`Assets opened from the wallet's tab shows the list${viaManage ? ", also after an earlier Manage asset authority was left by Back to wallet" : " "}`, async () => {
  seedHeldWallet();
  const { props } = testOperationScreen({});
  props.operations.assetBalances.mockResolvedValue([]);
  operationsOf.fake = () => ({ ...props.operations, wallet: () => ({ address: recordedAddresses()[0] }) });
  mocks.open.mockResolvedValue({ net, nethash: net.chain.nethash });
  render(<App />);
  await unlockFromChooser("Test profile");
  await screen.findByText(/^Read at block/, { selector: ".connection-note" });
  let detail = await openMainWallet();
  if (viaManage) {
    const manage = await vi.waitFor(() => { const found = [...mainContent().querySelectorAll("button")].find(button => button.textContent === "Manage asset authority"); if (!found) throw new Error("no row yet"); return found; });
    fireEvent.click(manage);
    await vi.waitFor(() => expect(mainContent().querySelector(".panel-head h2")?.textContent).toBe("Asset"));
    expect(mainContent().textContent).not.toContain("Native assets");
    fireEvent.click(screen.getByRole("button", { name: /Back to wallet/ }));
    const heading = await screen.findByRole("heading", { name: "Main", level: 2 });
    detail = within(heading.closest<HTMLElement>(".wallet-detail-shell")!);
  }
  fireEvent.click(detail.getByRole("button", { name: "Assets" }));
  await vi.waitFor(() => expect(mainContent().getAttribute("data-page")).toBe("assets"));
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(mainContent().textContent).toContain("Native assets");
});

test("a wrong password on Clear all data leaves the kept warning of an unanswered send", async () => {
  const [held] = recordedAddresses();
  const pin = { chainId: "27668", genesisHash: "ab".repeat(32) };
  forgetUnresolved();
  holdUnresolved(held, "ee".repeat(32), pin);
  mocks.open.mockResolvedValue({ net, nethash: net.chain.nethash });
  render(<App />);
  await unlockFromChooser("Test profile");
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("button", { name: /Clear all data/ }));
  fireEvent.change(await screen.findByLabelText(/^Profile password/), { target: { value: "not the password" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear local data" }));
  await screen.findByRole("alert");
  expect(testVault.currentProfile("profile")).toBeTruthy();
  expect(unresolvedSend(held, pin)).toBe("ee".repeat(32));
});

test("a wrong password on Remove profile (chooser) leaves the kept warning of an unanswered send", async () => {
  const [held] = recordedAddresses();
  const pin = { chainId: "27668", genesisHash: "ab".repeat(32) };
  forgetUnresolved();
  holdUnresolved(held, "ee".repeat(32), pin);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove Test profile" }));
  fireEvent.change(await screen.findByLabelText(/^Profile password/), { target: { value: "not the password" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove profile" }));
  await screen.findByRole("alert");
  expect(testVault.currentProfile("profile")).toBeTruthy();
  expect(unresolvedSend(held, pin)).toBe("ee".repeat(32));
});

for (const how of ["leave" as const, "network" as const]) test(`the Send form is empty again after ${how === "leave" ? "the page was left " : "the profile switched to another network"}`, async () => {
  const [held] = recordedAddresses();
  testVault.seed({ theme: "dark", userProfiles: [{ id: "profile", name: "Test profile", createdAt: "2026-01-01", network: { kind: "custom", relay: "http://127.0.0.1:27670/api" }, currency: "USD", hideBalances: false, selectedWalletId: "held", wallets: [{ id: "held", name: "Main", kind: "phrase", address: held, index: 0, createdAt: "2026-01-01" }], contacts: [] }] });
  const { props } = testOperationScreen({});
  props.operations.assetBalances.mockResolvedValue([]);
  operationsOf.fake = () => ({ ...props.operations, wallet: () => ({ address: held }) });
  mocks.open.mockResolvedValue({ net, nethash: net.chain.nethash });
  render(<App />);
  await unlockFromChooser("Test profile");
  await screen.findByText(/^Read at block/, { selector: ".connection-note" });
  const detail = await openMainWallet();
  fireEvent.click(detail.getByRole("button", { name: "Send" }));
  const memo = () => document.querySelector<HTMLTextAreaElement>("#send-memo");
  await vi.waitFor(() => expect(memo()).toBeTruthy());
  fireEvent.change(memo()!, { target: { value: "rent, test network" } });
  fireEvent.change(document.querySelector<HTMLInputElement>("#send-amount")!, { target: { value: "12.5" } });
  fireEvent.change(screen.getByPlaceholderText("Enter an address or registered name"), { target: { value: recordedAddresses()[1] } });
  await new Promise(resolve => setTimeout(resolve, 30));
  if (how === "leave") {
    fireEvent.click(screen.getByRole("button", { name: /Back to wallet/ }));
    const again = within((await screen.findByRole("heading", { name: "Main", level: 2 })).closest<HTMLElement>(".wallet-detail-shell")!);
    fireEvent.click(again.getByRole("button", { name: "Send" }));
  } else {
    const opens = mocks.open.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /choose network$/ }));
    const options = within(await screen.findByRole("group", { name: "Networks" })).getAllByRole("button").filter(button => !(button as HTMLButtonElement).disabled && button.getAttribute("aria-pressed") === "false");
    fireEvent.click(options[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Use this network" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Switch to / }));
    await vi.waitFor(() => expect(mocks.open.mock.calls.length).toBeGreaterThan(opens));
    expect(mocks.open.mock.calls.at(-1)![0]).toMatchObject({ relay: "http://127.0.0.1:27669/api" });
    await vi.waitFor(() => expect(testVault.currentProfile("profile")!.network.relay).toBe("http://127.0.0.1:27669/api"));
  }
  await vi.waitFor(() => expect(memo()).toBeTruthy());
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(memo()!.value).toBe("");
});
