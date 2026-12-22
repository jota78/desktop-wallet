// @vitest-environment jsdom
// The seat filter over real reads: a block lands between the directory read and the roster read.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { WalletGovernance } from "./GovernancePage";
import { addressFor } from "./test/addresses";
import { RECORDED } from "./test/heartwoodReplay";
import { recordedNetwork } from "./test/replay";
import { loadWalletData } from "./walletData";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const sample = RECORDED.validators.validators[0]!;
const listed = ["alder", "balsam", "cedar"].map((name, i) => ({ ...sample, name, address: addressFor("zz-" + i), status: "active", ranking: { ...sample.ranking, rank: i + 1 } }));
const at = (height: number) => ({ index: height, hash: height.toString(16).padStart(64, "0") });

async function page() {
  let directory = 600, roster = 600, fails = false;
  const { net } = await recordedNetwork({ overrides: {
    "/validator/list": () => ({ block_identifier: at(directory), validators: listed, total_count: 3, next_offset: null }),
    "/round/validators": () => { if (fails) throw new Error("offline"); return { block_identifier: at(roster), round: 12, seats: 2, validators: listed.slice(0, 2).map(({ name, address }) => ({ name, address })) }; },
  } });
  const view = async () => <WalletGovernance net={net} data={await loadWalletData(net, [])} selectedWalletId="" onSelectWallet={() => {}} selected={null} directoryOnly />;
  const { rerender } = render(await view());
  await screen.findByRole("button", { name: "Seated 2" });
  const select = screen.getByLabelText<HTMLSelectElement>("Filter validators by status");
  fireEvent.change(select, { target: { value: "standby" } });
  const state = () => ({ filter: select.value, rows: screen.getAllByRole("button", { name: /^Details for / }).length, note: !!screen.queryByText("Seat data unavailable.") });
  const block = async (listAt: number, rosterAt: number, fail = false) => {
    directory = listAt; roster = rosterAt; fails = fail;
    const next = await view();
    await act(async () => { rerender(next); await new Promise(done => setTimeout(done, 20)); });
    return state();
  };
  return { block, state };
}

const kept = { filter: "standby", rows: 1, note: false };
const dropped = { filter: "all", rows: 3, note: true };

test("both reads at one block keep the filter", async () => {
  const { block, state } = await page();
  expect(state()).toEqual(kept);
  expect(await block(601, 601)).toEqual(kept);
});

test("a block between the two reads keeps the filter", async () => {
  const { block } = await page();
  const during = await block(601, 602);
  const after = await block(603, 603);
  expect(during).toEqual(kept);
  expect(after).toEqual(kept);
});

test("a failed roster, and one for an older block, drop the seats", async () => {
  const { block } = await page();
  expect(await block(601, 601, true)).toEqual(dropped);
  expect(await block(602, 602)).toEqual(kept);
  expect(await block(603, 601)).toEqual(dropped);
});
