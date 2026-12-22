// @vitest-environment jsdom
// Activity on a network whose lock features are not in force. The node then has no route /account/locks (404 route_not_found).
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { decodeNodeAnswer } from "./shared/wallet-ops/heartwood";
import { RECORDED, FUNDED_ADDRESS as address } from "./test/heartwoodReplay";
import { recordedNetwork } from "./test/replay";
import { WalletActivity } from "./WalletPages";
import { loadWalletData } from "./walletData";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const notServed = () => decodeNodeAnswer(404, JSON.stringify({ code: 5001, message: "route_not_found", description: "x", retriable: false, details: {} }));
const failing = () => decodeNodeAnswer(503, JSON.stringify({ code: 5003, message: "unavailable", description: "x", retriable: true, details: {} }));
const none = () => ({ block_identifier: RECORDED.status.current_block_identifier, timestamp: 1, locks: [], total_count: 0 });
const on = { ...RECORDED.configuration, seedbed: { assets: true, time_locks: true, htlc: true, swaps: true } };
const off = { ...RECORDED.configuration, seedbed: { assets: false, time_locks: false, htlc: false, swaps: false } };
const htlcOnly = { ...RECORDED.configuration, seedbed: { assets: false, time_locks: false, htlc: true, swaps: false } };

test.each([
  ["features off (as recorded, no seedbed member)", RECORDED.configuration, notServed, false],
  ["features off (all false)", off, notServed, false],
  ["control: features on, no lock", on, none, false],
  ["control: features on, the read fails", on, failing, true],
  ["control: only hash locks on, the read fails", htlcOnly, failing, true],
  ["control: the configuration fails and the lock read fails", new Error("no"), failing, true],
])("incoming locks are asked for only where the network has them: %s", async (_, configuration, locks, warned) => {
  const asked = vi.fn(locks);
  let opened = false;
  const { net } = await recordedNetwork({ overrides: {
    "/account/locks": asked,
    "/network/configuration": () => { if (opened && configuration instanceof Error) throw configuration; return configuration instanceof Error ? on : configuration; },
  } });
  opened = true;
  const data = await loadWalletData(net, [{ id: "me", name: "Mine", address }]);
  render(<WalletActivity net={net} data={data} selectedWalletId="me" onSelectWallet={() => {}} />);
  await waitFor(() => expect(document.querySelectorAll(".wt-entry-detail").length).toBeGreaterThan(0));
  await new Promise(done => setTimeout(done, 150));
  const text = screen.queryByText(/incoming locks could not be checked/)?.textContent ?? null;
  expect(text !== null).toBe(warned);
});
