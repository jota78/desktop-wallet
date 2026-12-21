// @vitest-environment jsdom
// Privacy mode hides addresses in Activity and from the searches, as it does in the wallet band, Contacts, Accounts and Notifications.
import type { ComponentProps } from "react";
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Contacts } from "./ContactIndex";
import { WalletActivity, shortAddress } from "./WalletPages";
import { historyOf, loadWalletData } from "./walletData";
import type { WalletReference } from "./storage";
import { recordedHistories, recordedNetwork } from "./test/replay";

afterEach(cleanup);

async function openActivity(hideBalances: boolean) {
  const { net } = await recordedNetwork();
  const [address] = recordedHistories();
  const wallet: WalletReference = { id: "wallet", name: "Watched", kind: "watch", address, createdAt: "2026-01-01" };
  const data = await loadWalletData(net, [wallet]);
  const { records } = await historyOf(net, address);
  const others = [...new Set(records.flatMap(record => record.details.kind === "transfer" ? [record.sender, ...record.details.recipients.map(entry => entry.address)] : []))];
  expect(others.length).toBeGreaterThan(1);
  const { container } = render(<WalletActivity net={net} data={data} selectedWalletId="wallet" onSelectWallet={() => {}} hideBalances={hideBalances} />);
  await screen.findAllByText(/confirmed in block \d+/);
  const table = () => container.querySelectorAll("details");
  for (const row of table()) fireEvent.click(row.querySelector("summary")!);
  const text = () => [...table()].map(row => row.outerHTML).join("");
  return { others, text, rows: () => table().length, search: () => screen.getByRole("searchbox") };
}

test("an opened Activity row shows no address in privacy mode, whole or short", async () => {
  const { others, text } = await openActivity(true);
  for (const address of others) {
    expect(text()).not.toContain(address);
    expect(text()).not.toContain(shortAddress(address));
  }
  expect(text()).toContain("••••••••••••");
});

test("without privacy mode the same rows show the addresses", async () => {
  const { others, text } = await openActivity(false);
  for (const address of others) expect(text()).toContain(address);
});

test("the Activity search finds an address only while addresses are shown", async () => {
  const shown = await openActivity(false);
  fireEvent.change(shown.search(), { target: { value: shown.others[1] } });
  expect(shown.rows()).toBeGreaterThan(0);
  cleanup();
  const masked = await openActivity(true);
  fireEvent.change(masked.search(), { target: { value: masked.others[1] } });
  expect(masked.rows()).toBe(0);
});

test("the contact search finds an address only while addresses are shown", () => {
  const props: Omit<ComponentProps<typeof Contacts>, "privateMode"> = { contacts: [{ id: "c", name: "Alder", address: "tice1qqqsearchable", note: "" }], theme: "dark", onSaveIcon: async () => {}, onAdd: () => {}, onEdit: () => {}, onDelete: () => {}, onCopy: () => {} };
  const view = render(<Contacts {...props} privateMode={false} />);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "searchable" } });
  expect(screen.getByText("Alder")).toBeTruthy();
  view.rerender(<Contacts {...props} privateMode />);
  expect(screen.queryByText("Alder")).toBeNull();
});
