// The turns of the requests to a node. A node answers one client only so many requests at one time and
// refuses the next at once with `unavailable`: a relay eight, an indexer three, and each of them one
// heavy read (`docs/spec/api.md` and `indexer.md`, limits, with a node's default settings). The pages,
// the alerts and the wallet's own reads at each block do not know of each other, so they queue here.

/** Requests sent to one relay at one time: two fewer than it answers, for another program on this computer. */
export const RELAY_PLACES = 6;
/** Requests sent to one indexer at one time. */
export const INDEXER_PLACES = 3;
/** Requests sent to one relay in any 60 seconds: a relay takes 300 of one client in a minute, then none until it is over. */
export const RELAY_PER_MINUTE = 280;
/** As many of them at most read one thing of a list each (a name, a lock), so a long list leaves room for the wallet's own reads. */
export const LIST_PER_MINUTE = 200;
const LIST = /^\/(name|lock)$/;
/** The routes a relay or an indexer answers one at a time. */
const HEAVY = /^\/(account\/(all-balances|locks)|asset|asset\/(list|holders)|finality\/(evidence|proof)|name\/list|validator\/(voters|snapshot|sharing|funding|reliability)|search\/(blocks|votes|missed-slots))$/;
/** Routes only an indexer has. Every connection asks one first (`/indexer/status`). */
const INDEXER = /^\/(indexer|search)\//;

type Waiting = { readonly heavy: boolean; readonly list: boolean; readonly start: () => void; readonly refuse: (error: unknown) => void };
type Node = { live: number; heavy: boolean; places: number; waiting: Waiting[]; sent: { readonly at: number; readonly list: boolean }[]; timer?: ReturnType<typeof setTimeout> };
const nodes = new Map<string, Node>();

function isHeavy(route: string, body: unknown): boolean {
  const offset = (body as { readonly offset?: unknown } | null)?.offset;
  return HEAVY.test(route) || (typeof offset === "number" && offset >= 1_000);
}

/** Starts what may start, in the order it was asked for; a heavy read that must wait holds up no light one. */
function advance(node: Node): void {
  const now = performance.now();
  while (node.sent.length > 0 && node.sent[0]!.at <= now - 60_000) node.sent.shift();
  for (let i = 0; i < node.waiting.length && node.live < node.places;) {
    const next = node.waiting[i]!;
    const spent = node.places === RELAY_PLACES && (node.sent.length >= RELAY_PER_MINUTE || (next.list && node.sent.filter(one => one.list).length >= LIST_PER_MINUTE));
    if (spent) node.timer ??= setTimeout(() => { node.timer = undefined; advance(node); }, 500);
    if (spent || (next.heavy && node.heavy)) { i += 1; continue; }
    node.waiting.splice(i, 1);
    node.live += 1;
    node.sent.push({ at: now, list: next.list });
    if (next.heavy) node.heavy = true;
    next.start();
  }
}

/**
 * Runs `send` when the node at `base` has a place for it. When `endsAll` says of a failure that the node will answer
 * the waiting ones no better (it is silent, or limits requests), they get the same failure and are not sent.
 */
export async function inTurn<T>(base: string, route: string, body: unknown, send: () => Promise<T>, endsAll: (error: unknown) => boolean): Promise<T> {
  let node = nodes.get(base);
  if (!node) nodes.set(base, node = { live: 0, heavy: false, places: RELAY_PLACES, waiting: [], sent: [] });
  const at = node;
  if (INDEXER.test(route)) at.places = INDEXER_PLACES;
  const heavy = isHeavy(route, body);
  await new Promise<void>((start, refuse) => { at.waiting.push({ heavy, list: LIST.test(route), start, refuse }); advance(at); });
  try {
    return await send();
  } catch (error) {
    if (endsAll(error)) for (const waiting of at.waiting.splice(0)) waiting.refuse(error);
    throw error;
  } finally {
    at.live -= 1;
    if (heavy) at.heavy = false;
    advance(at);
  }
}
