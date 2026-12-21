import { describe, expect, it } from "vitest";
import { readAccountLocksFrom } from "./chainReads";

const ME = "tice1me";
const OTHER = "tice1other";
const H = (n: number) => n.toString(16).padStart(64, "0");
const lock = (n: number) => ({ lock_id: H(n), kind: "htlc", role: "recipient", currency: { symbol: "ROOT", decimals: 18, metadata: { asset_id: "0".repeat(64) } }, amount: "1", sender: OTHER, recipient: ME, claimable_now: true });
describe("a lock list whose pages do not move on", () => {
  const fake = (second: unknown) => ({ networkName: "n", target: { relay: "http://r/api", indexer: null }, configuration: async () => ({}),
    post: async (_b: string, _r: string, body: { offset: number }) => body.offset === 0 ? { locks: Array.from({ length: 100 }, (_, i) => lock(i)), total_count: 150, next_offset: 100 } : second }) as never;
  it("is refused, not shown as complete", async () => {
    await expect(readAccountLocksFrom(fake({ locks: [lock(100)], total_count: 150, next_offset: 100 }), ME)).rejects.toMatchObject({ code: "bad-answer" });
    await expect(readAccountLocksFrom(fake({ locks: [], total_count: 150, next_offset: 200 }), ME)).rejects.toMatchObject({ code: "bad-answer" });
  });
  it("ends at a page without a next offset", async () => {
    const all = await readAccountLocksFrom(fake({ locks: Array.from({ length: 50 }, (_, i) => lock(100 + i)), total_count: 150, next_offset: null }), ME);
    expect([all.locks.length, all.next, all.total]).toEqual([150, null, 150]);
  });
});
