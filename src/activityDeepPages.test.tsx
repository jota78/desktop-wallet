// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WalletActivity } from "./WalletPages";
import { loadWalletData } from "./walletData";
import { openHeartwood } from "./heartwoodNetwork";
import { ChainError } from "./heartwood";
import type { WalletReference } from "./storage";
import validator from "./test/devnet-validator-history-with-block-credits.json";
import { INDEXER, RELAY, recordedPost } from "./test/replay";
afterEach(cleanup);
const VALIDATOR = "tice1zrldj8fv3s6sfxzysp5v25rnnryv2u5hcug49zs727x2wknhth4sffgwhu";

// From offset 1,000 the indexer answers a second such read of a client with 503 at once (docs/spec/indexer.md, "Heavy reads").
async function activity() {
  const indexer = { heavy: 0, refused: 0, answered: 0, hold: null as Promise<void> | null };
  const { post: recorded } = recordedPost({ overrides: { "/search/blocks": {
    block_identifier: { index: 1, hash: "00".repeat(32) }, timestamp: 0, total_count: 0,
    blocks: validator.transactions.filter(item => (item.transaction.metadata as { kind: string }).kind === "block").map(item => ({
      block_identifier: item.block_identifier, timestamp: 0, producer: VALIDATOR, round: 1, number_of_transactions: 0, payload_length: 0, total_fee: "0",
      reward: "1800000000000000000", forger_payout: item.transaction.operations.find(op => op.type === "REWARD")?.amount.value ?? "0",
    })),
  } } });
  const post: typeof recorded = async (base, route, body) => {
    if (route !== "/search/transactions") return recorded(base, route, body);
    const offset = Number((body as { offset?: number }).offset ?? 0);
    const deep = offset >= 1000;
    if (deep && indexer.heavy > 0) { indexer.refused += 1; throw new ChainError("unavailable", "busy", { status: 503 }); }
    if (deep) indexer.heavy += 1;
    await new Promise(resolve => setTimeout(resolve, 1));
    if (deep && indexer.answered > 0) await indexer.hold;
    if (deep) { indexer.heavy -= 1; indexer.answered += 1; }
    return { ...JSON.parse(JSON.stringify(validator)), total_count: 5000, next_offset: offset + 25 } as never;
  };
  const { net } = await openHeartwood({ relay: RELAY, indexer: INDEXER }, post);
  const wallet: WalletReference = { id: "wallet", name: "Validator", kind: "watch", address: VALIDATOR, createdAt: "2026-01-01" };
  const data = await loadWalletData(net, [wallet]);
  const view = (height: bigint) => <WalletActivity net={net} data={{ ...data, height }} selectedWalletId="wallet" onSelectWallet={() => {}} />;
  const { container, rerender } = render(view(data.height));
  const listed = () => screen.findAllByText(/confirmed in block \d+/, {}, { timeout: 5_000 });
  const older = async (page: number) => {
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByText(new RegExp(`Page ${page}\\b`));
  };
  await listed();
  return { indexer, container, listed, older, newBlock: () => rerender(view(data.height + 1n)) };
}
const described = (container: HTMLElement) => expect(container.querySelector("details summary")!.textContent).toContain("Block reward");

test.each([39, 40])("after %i times Older the indexer refuses no read of the page", { timeout: 30_000 }, async clicks => {
  const { indexer, container, listed, older } = await activity();
  for (let i = 0; i < clicks; i += 1) { await older(i + 2); await listed(); }
  await waitFor(() => described(container), { timeout: 5_000 });
  expect(indexer.refused).toBe(0);
});

test.each(["Older", "a new block"])("%s while a late page is still being described leaves no page without its list", { timeout: 30_000 }, async next => {
  const { indexer, container, listed, older, newBlock } = await activity();
  for (let i = 0; i < 39; i += 1) { await older(i + 2); await listed(); }
  // The list of page 41 is answered, and the read of its words is held until the next list was asked for.
  let release = () => {};
  indexer.hold = new Promise(resolve => { release = resolve; });
  await older(41);
  await listed();
  await waitFor(() => expect([indexer.answered, indexer.heavy]).toEqual([1, 1]), { timeout: 5_000 });
  if (next === "Older") await older(42);
  else newBlock();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  release();
  await waitFor(() => expect(indexer.answered + indexer.refused).toBe(4), { timeout: 5_000 });
  expect(indexer.refused).toBe(0);
  await listed();
  expect(screen.queryByText(/could not be read/)).toBeNull();
  await waitFor(() => described(container), { timeout: 5_000 });
});
