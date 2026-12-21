// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Network } from "./chainTypes";
import { WrongPasswordOrCorrupt } from "./test/chainErrors";
import { nextPhrase } from "./test/phrases";
import { keyOf } from "./test/addresses";
import { KEYSTORE, KEYSTORE_PHRASE } from "./test/keystore";
import App from "./App";
import { DEVICE_SETTINGS } from "./deviceSettings";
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

// "Clear all data" says that it removes the preferences: they go with the data.

test("Clear all data removes the preferences of the device too", async () => {
  testVault.seed({ theme: "dark", userProfiles: [{ id: "profile", name: "Test profile", createdAt: "2026-01-01", network: PQ_NETWORK, currency: "USD", hideBalances: false, wallets: [], selectedWalletId: null, contacts: [] }] } as never);
  window.localStorage.setItem(DEVICE_SETTINGS.lockMinutes, "session");
  window.localStorage.setItem(DEVICE_SETTINGS.lockOnSleep, "0");
  window.localStorage.setItem(DEVICE_SETTINGS.devMode, "1");
  try {
    mocks.open.mockResolvedValue({ net, nethash: net.chain.nethash });
    render(<App />);
    await unlockFromChooser("Test profile");
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: /Clear all data/ }));
    fireEvent.change(await screen.findByLabelText(/^Profile password/), { target: { value: TEST_PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Clear local data" }));
    await screen.findByRole("heading", { name: "Welcome to IceRoot" });
    expect(Object.values(DEVICE_SETTINGS).filter(key => window.localStorage.getItem(key) !== null)).toEqual([]);
  } finally { window.localStorage.clear(); }
});
