// @vitest-environment jsdom
// The indexer lists only what is in a block, so no history page ever holds a waiting transaction: Activity takes the number from the account.
import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WalletActivity } from "./WalletPages";
import { loadWalletData } from "./walletData";
import { FUNDED_ADDRESS, RECORDED } from "./test/heartwoodReplay";
import { recordedNetwork } from "./test/replay";

afterEach(cleanup);

async function show(details: Record<string, unknown>, props: { embedded?: boolean; compact?: boolean } = {}, history?: unknown) {
  const { net } = await recordedNetwork({ overrides: { "/account/details": { ...RECORDED.details, ...details }, ...(history ? { "/search/transactions": history } : {}) } });
  const data = await loadWalletData(net, [{ id: "me", name: "Main", address: FUNDED_ADDRESS }]);
  render(<WalletActivity net={net} data={data} selectedWalletId="me" onSelectWallet={() => {}} {...props} />);
  if (history) await screen.findByText("No transactions yet.");
  else await screen.findAllByText(/confirmed in block/);
}
const figure = () => screen.getByText(/^Pending/).nextElementSibling?.textContent;

test.each([["2", "0", null], ["3", "1", "1 transaction of this wallet is waiting for a block. You will see it here once it is in one."], ["5", "3", "3 transactions of this wallet are waiting for a block. You will see them here once they are in one."]])("with nonce 2 and mempool nonce %s, %s are pending", async (mempool_nonce, count, words) => {
  await show({ nonce: "2", mempool_nonce });
  expect(figure()).toBe(count);
  expect(screen.queryByText(/waiting for a block/)?.textContent ?? null).toBe(words);
  cleanup();
  await show({ nonce: "2", mempool_nonce }, { embedded: true });
  expect(screen.getByRole("button", { name: `${count} pending` })).toBeTruthy();
  expect(screen.queryByText(/waiting for a block/)?.textContent ?? null).toBe(words);
});

test("the first transaction of an account is announced while the history is still empty", async () => {
  await show({ nonce: "0", mempool_nonce: "1" }, {}, { ...RECORDED.history, transactions: [], total_count: 0, next_offset: null });
  expect(figure()).toBe("1");
  expect(screen.getByText(/^1 transaction of this wallet is waiting/)).toBeTruthy();
});

test("a relay that does not count the waiting ones, or a block between the two reads of the account, announces none", async () => {
  await show({ mempool_nonce: undefined });
  expect(figure()).toBe("0");
  cleanup();
  // The balance was read at nonce 2, the details one block later: the transaction with nonce 3 is in that block.
  await show({ nonce: "3", mempool_nonce: "3" });
  expect(figure()).toBe("0");
});
