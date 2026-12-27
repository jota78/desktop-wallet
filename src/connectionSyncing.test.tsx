// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import App from "./App";
import { writeSetting } from "./deviceSettings";
import { openHeartwood } from "./heartwoodNetwork";
import { FUNDED_ADDRESS, INDEXER_BASE, RECORDED, RELAY_BASE, replay } from "./test/heartwoodReplay";
import { testVault, unlockFromChooser } from "./test/vaultHarness";

const mocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("./network", async original => ({ ...await original<typeof import("./network")>(), openNetwork: mocks.open }));
vi.mock("./profileVault", async original => {
  const { testVault: harness } = await import("./test/vaultHarness");
  return harness.asModule(await original<typeof import("./profileVault")>());
});

const network = { kind: "custom", relay: RELAY_BASE, indexer: INDEXER_BASE } as const;

beforeEach(() => {
  writeSetting("devMode", "0");
  testVault.reset();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => { cleanup(); testVault.reset(); vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

test.each([
  { synced: false, step: 500, chip: /Syncing/, words: /still catching up.*from an earlier block/ },
  { synced: true, step: 1, chip: /Live/, words: /Balances and activity are up to date/ },
])("the chip and the Connection page of a relay that answers synced: $synced", async ({ synced, step, chip, words }) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let height = 1_000;
  const status = () => {
    height += step;
    return { ...structuredClone(RECORDED.status),
      current_block_identifier: { ...RECORDED.status.current_block_identifier, index: height },
      sync_status: { current_index: height, target_index: synced ? height : 200_000, stage: synced ? "idle" : "syncing", synced } };
  };
  const { net } = await openHeartwood(network, replay({ "/network/status": status }).post);
  mocks.open.mockResolvedValue({ net, nethash: net.chain.nethash, chainId: "27668" });
  testVault.seed({
    theme: "dark", activeProfileId: "profile", activeProfileIsDemo: false,
    userProfiles: [{ id: "profile", name: "Test profile", createdAt: "2026-01-01", network, currency: "USD", hideBalances: false, selectedWalletId: "w1",
      wallets: [{ id: "w1", name: "Funded", kind: "watch", address: FUNDED_ADDRESS, createdAt: "2026-01-01" }], contacts: [] }],
  } as never);
  render(<App />);
  await unlockFromChooser(/Test profile/);
  await screen.findByRole("heading", { name: "Overview" });
  await vi.waitFor(() => expect(document.querySelector(".connection-chip")?.textContent).toMatch(/Live|Syncing/));
  for (let block = 0; block < 3; block++) await vi.advanceTimersByTimeAsync(8_000);
  expect(document.querySelector(".connection-chip")?.textContent).toMatch(chip);
  fireEvent.click(document.querySelector(".connection-chip")!);
  await screen.findByRole("heading", { name: "Connection" });
  expect(document.querySelector(".connection-summary")?.textContent).toMatch(words);
});
