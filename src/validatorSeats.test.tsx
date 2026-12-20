// @vitest-environment jsdom
// The Seated/Standby filters of the validator table: the Vote page offers no filter it cannot apply, and a new block
// keeps the seats last read until the new roster is in.
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WalletGovernance } from "./GovernancePage";
import { ValidatorTable } from "./ValidatorTable";
import { loadWalletData } from "./walletData";
import { addressFor } from "./test/addresses";
import { RECORDED } from "./test/heartwoodReplay";
import { recordedNetwork } from "./test/replay";

afterEach(() => { cleanup(); });

const listed = Array.from({ length: 60 }, (_, i) => {
  const sample = RECORDED.validators.validators[0];
  return {
    ...sample, name: "v" + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26),
    address: addressFor("directory-" + i), status: "active",
    ranking: { ...sample.ranking, rank: i + 1, seated: i < 53, within_cutoff: i < 53 },
  };
});
// 53 seats: ranks 2 to 54 hold them, so rank 1 (listed[0]) is on standby.
const seatedRows = listed.slice(1, 54).map(({ address, name }) => ({ address, name }));
const metric = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
const firstRanked = () => screen.queryByRole("button", { name: "Details for " + listed[0].name });

test("Vote page: no 'on standby' filter, since the page reads no seats", async () => {
  const block = { index: 600, hash: "b".repeat(64) };
  const { net } = await recordedNetwork({ overrides: {
    "/validator/list": { block_identifier: block, validators: listed, next_offset: null, total_count: listed.length },
    "/round/validators": { block_identifier: block, validators: seatedRows, seats: 53 },
  } });
  const data = await loadWalletData(net, []);
  // 60 registered validators, 53 seats: seven wait for a seat.
  expect(data.validators).toHaveLength(60);
  expect(data.validators.filter(item => item.status === "standby")).toHaveLength(0);
  const candidates = data.validators.map(({ name, address }) => ({ name, address }));
  // As VotePage renders it: `choice` set, no `seating`.
  render(<ValidatorTable directory={data.validators} candidates={candidates} net={net}
    choice={{ names: [], maximum: 53, change: () => {} }} />);
  const select = screen.getByLabelText<HTMLSelectElement>("Filter validators by status");
  expect([...select.options].map(item => item.value)).not.toContain("standby");
});

test("Validators page: a new block keeps the seats and the Seated filter while the roster is read again", async () => {
  let tip = { index: 600, hash: "b".repeat(64) };
  const { net } = await recordedNetwork({ overrides: {
    "/validator/list": () => ({ block_identifier: tip, validators: listed, next_offset: null, total_count: listed.length }),
    "/round/validators": () => ({ block_identifier: tip, validators: seatedRows, seats: 53 }),
  } });
  const props = { net, selectedWalletId: "", onSelectWallet: () => {}, selected: null, directoryOnly: true } as const;
  const first = await loadWalletData(net, []);
  const view = render(<WalletGovernance {...props} data={first} />);
  fireEvent.click(await screen.findByRole("button", { name: "Seated 53" }));
  expect(metric("Seated")).toBe("53");
  expect(firstRanked()).toBeNull();

  // The next block: the app reads the directory again (the same validators, the same seats) and passes the new data.
  tip = { index: 601, hash: "c".repeat(64) };
  const second = await loadWalletData(net, []);
  // The roster of the new block is asked for after this render; its answer has not arrived yet (one request to the relay).
  view.rerender(<WalletGovernance {...props} data={second} />);
  const during = { seated: metric("Seated"), standby: metric("Standby"), firstRankedShown: firstRanked() !== null,
    tabDisabled: screen.getByRole<HTMLButtonElement>("button", { name: /^Seated/ }).disabled,
    filter: screen.getByLabelText<HTMLSelectElement>("Filter validators by status").value };
  await screen.findByRole("button", { name: "Seated 53" });
  expect(during).toEqual({ seated: "53", standby: "7", firstRankedShown: false, tabDisabled: false, filter: "seated" });
});
