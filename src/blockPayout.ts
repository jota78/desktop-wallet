// What a block-level record of an account's history is. The indexer lists, next to the transactions, a record for every block
// (`metadata.kind` `block`): one `DONATION` operation per donation recipient and a `REWARD` operation for the producer. While
// the block reward is 0 and a block holds no fees, every amount in it is 0: the block paid the account nothing, and the record is
// not a line of its history. A payout above 0 is a fee share when the block's reward is 0 (the producer's share of the fees) and
// a block reward when it is above 0; the record alone does not say which, the block's header does (`reward` in
// `/search/blocks`). A producer jailed for a double sign gets the fees only: the header keeps the reward, but the block credits
// less than it, so that payout is a fee share too. Where the header could not be read the payout is just a block payout. Pure, apart from the one read.

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);

/** Where a payout above 0 came from. `unknown`: the block's header was not read. */
export type PayoutSource = "fee_share" | "block_reward" | "unknown";

/** The heights of the blocks the viewer has a payout above 0 in, among the records of a `/search/transactions` answer. */
export function paidBlockHeights(items: readonly unknown[], viewer: string): number[] {
  const heights = new Set<number>();
  for (const item of items) {
    const found = isRecord(item) ? item : {};
    const transaction = isRecord(found["transaction"]) ? found["transaction"] : {};
    const metadata = isRecord(transaction["metadata"]) ? transaction["metadata"] : {};
    const height = isRecord(found["block_identifier"]) ? found["block_identifier"]["index"] : undefined;
    if (metadata["kind"] !== "block" || typeof height !== "number" || !Array.isArray(transaction["operations"])) continue;
    const paid = transaction["operations"].some(raw => {
      const op = isRecord(raw) ? raw : {};
      const amount = isRecord(op["amount"]) ? op["amount"]["value"] : undefined;
      return op["type"] === "REWARD" && isRecord(op["account"]) && op["account"]["address"] === viewer && typeof amount === "string" && /^[1-9][0-9]{0,40}$/.test(amount);
    });
    if (paid) heights.add(height);
  }
  return [...heights];
}

/** What the block of each block-level record of a `/search/transactions` answer credited in all (the payout and the donations), by height. */
export function creditedByHeight(items: readonly unknown[]): ReadonlyMap<number, bigint> {
  const credited = new Map<number, bigint>();
  for (const item of items) {
    const found = isRecord(item) ? item : {};
    const transaction = isRecord(found["transaction"]) ? found["transaction"] : {};
    const metadata = isRecord(transaction["metadata"]) ? transaction["metadata"] : {};
    const height = isRecord(found["block_identifier"]) ? found["block_identifier"]["index"] : undefined;
    if (metadata["kind"] !== "block" || typeof height !== "number" || !Array.isArray(transaction["operations"])) continue;
    credited.set(height, transaction["operations"].reduce((sum: bigint, raw) => {
      const op = isRecord(raw) ? raw : {};
      const amount = isRecord(op["amount"]) ? op["amount"]["value"] : undefined;
      return (op["type"] === "REWARD" || op["type"] === "DONATION") && typeof amount === "string" && /^[0-9]{1,41}$/.test(amount) ? sum + BigInt(amount) : sum;
    }, 0n));
  }
  return credited;
}

/** The source a block's header says: no reward is a fee share, a reward is a block reward, an unreadable reward is unknown. */
export function sourceOfReward(reward: unknown, credited?: bigint): PayoutSource {
  if (typeof reward !== "string" || !/^(0|[1-9][0-9]{0,40})$/.test(reward)) return "unknown";
  // A block credits its reward and the unburned fees. Less than the reward: the producer's share was withheld, and it got fees only.
  return BigInt(reward) === 0n || (credited !== undefined && credited < BigInt(reward)) ? "fee_share" : "block_reward";
}

/**
 * The source of the payouts `account` has in the blocks at `heights`, by height, read from the indexer's block search for that
 * producer in one request (a search by producer is not a heavy read). A height the answer does not carry, and every height when
 * the read fails, is `unknown`: the history never fails for a header.
 */
export async function readPayoutSources(search: (body: Json) => Promise<Json>, account: string, heights: readonly number[], credited: ReadonlyMap<number, bigint> = new Map()): Promise<ReadonlyMap<number, PayoutSource>> {
  const sources = new Map<number, PayoutSource>();
  if (heights.length === 0) return sources;
  for (const height of heights) sources.set(height, "unknown");
  try {
    const answer = await search({ validator_identifier: { address: account }, min_block: Math.min(...heights), max_block: Math.max(...heights), offset: 0, limit: 100 });
    for (const raw of Array.isArray(answer["blocks"]) ? answer["blocks"] : []) {
      const block = isRecord(raw) ? raw : {};
      const height = isRecord(block["block_identifier"]) ? block["block_identifier"]["index"] : undefined;
      if (typeof height === "number" && sources.has(height) && block["producer"] === account) sources.set(height, sourceOfReward(block["reward"], credited.get(height)));
    }
  } catch {
    // The payouts keep the plain name.
  }
  return sources;
}
