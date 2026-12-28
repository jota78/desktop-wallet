import { beforeEach, expect, test, vi } from "vitest";
import { nodePost } from "./heartwood";

const bridge = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: bridge.invoke }));

/** A node that answers one client `places` requests at one time and one heavy read, as `docs/spec/api.md` and `indexer.md` say. */
function nodeWith(places: number, heavy: RegExp) {
  const seen = { live: 0, most: 0, heavy: 0, refused: 0, order: [] as string[] };
  bridge.invoke.mockImplementation(async (_: string, { request }: { request: { target: string } }) => {
    const busy = heavy.test(request.target);
    seen.order.push(request.target);
    if (seen.live >= places || (busy && seen.heavy > 0)) { seen.refused += 1; return { status: 503, headers: [], body: [...new TextEncoder().encode('{"code":6001,"message":"unavailable","retriable":true}')] }; }
    seen.live += 1; if (busy) seen.heavy += 1; seen.most = Math.max(seen.most, seen.live);
    await new Promise(resolve => setTimeout(resolve, 2));
    seen.live -= 1; if (busy) seen.heavy -= 1;
    return { status: 200, headers: [], body: [...new TextEncoder().encode("{}")] };
  });
  return seen;
}
beforeEach(() => { bridge.invoke.mockReset(); });

test("thirty reads of a relay at once are all answered: no more than eight are under way, and one heavy read", async () => {
  const seen = nodeWith(8, /locks|asset/);
  const routes = [...Array.from({ length: 30 }, () => "/lock"), "/account/locks", "/account/locks", "/asset/list", "/asset/list", "/asset"];
  await Promise.all(routes.map(route => nodePost("http://relay.test/api", route, {})));
  expect(seen).toMatchObject({ refused: 0, most: 6, live: 0 });
});

test("an indexer gets no more than three at once, from the first read on", async () => {
  const seen = nodeWith(3, /search\/blocks/);
  await Promise.all(["/indexer/status", "/search/blocks", "/search/blocks", ...Array.from({ length: 12 }, () => "/search/transactions")].map(route => nodePost("http://indexer.test/api", route, {})));
  expect(seen).toMatchObject({ refused: 0, most: 3 });
});

test("a heavy read that waits holds up no light one, and a relay does not wait for another node", async () => {
  const seen = nodeWith(8, /locks/);
  await Promise.all(["/account/locks", "/account/locks", "/network/status"].map(route => nodePost("http://light.test/api", route, {})));
  expect(seen.order).toEqual(["/account/locks", "/network/status", "/account/locks"]);
  let release = () => {};
  bridge.invoke.mockImplementation((_: string, { request }: { request: { base: string } }) => request.base.includes("slow") ? new Promise(resolve => { release = () => resolve({ status: 200, headers: [], body: [123, 125] }); }) : Promise.resolve({ status: 200, headers: [], body: [123, 125] }));
  const held = nodePost("http://slow.test/api", "/account/locks", {});
  await expect(nodePost("http://other.test/api", "/account/locks", {})).resolves.toEqual({});
  release(); await held;
});

test("a refused or failed read gives its place back, and a rate limit is not asked again by those that wait", async () => {
  bridge.invoke.mockRejectedValue("connection refused");
  const failed = await Promise.allSettled(Array.from({ length: 20 }, () => nodePost("http://dead.test/api", "/lock", {})));
  expect(failed.every(result => result.status === "rejected")).toBe(true);
  expect(bridge.invoke).toHaveBeenCalledTimes(20);
  bridge.invoke.mockReset();
  bridge.invoke.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 1)); return { status: 429, headers: [["retry-after", "7"]], body: [123, 125] }; });
  const limited = await Promise.allSettled(Array.from({ length: 20 }, () => nodePost("http://dead.test/api", "/lock", {})));
  expect(limited.every(result => result.status === "rejected" && (result.reason as { code: string }).code === "rate-limited")).toBe(true);
  expect(bridge.invoke.mock.calls.length).toBeLessThanOrEqual(6);
  bridge.invoke.mockResolvedValue({ status: 200, headers: [], body: [123, 125] });
  await expect(nodePost("http://dead.test/api", "/lock", {})).resolves.toEqual({});
});

test("a list of 256 names stays below what a relay takes in any minute, and the wallet's own reads still go at once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const sent: { at: number; route: string }[] = [];
    bridge.invoke.mockImplementation(async (_: string, { request }: { request: { target: string } }) => { sent.push({ at: performance.now(), route: request.target }); return { status: 200, headers: [], body: [123, 125] }; });
    const names = Promise.all(Array.from({ length: 512 }, () => nodePost("http://names.test/api", "/name", {})));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toHaveLength(200);
    await nodePost("http://names.test/api", "/network/status", {});
    expect(sent.at(-1)).toMatchObject({ route: "/network/status" });
    await vi.advanceTimersByTimeAsync(150_000);
    await names;
    expect(sent).toHaveLength(513);
    for (const { at } of sent) expect(sent.filter(other => other.at >= at && other.at < at + 60_000).length).toBeLessThanOrEqual(280);
  } finally { vi.useRealTimers(); }
});
