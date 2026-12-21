import { describe, expect, it } from "vitest";
import { createAlertReader, type HistoryPage } from "./alerts";

const ME = "tice1me";
const OTHER = "tice1other";
const H = (n: number) => n.toString(16).padStart(64, "0");
const transfer = (n: number) => ({ id: H(n), status: "confirmed", block: { id: H(9000 + n), height: BigInt(n), confirmations: 1n }, sender: OTHER, senderPublicKey: "", nonce: 1n, fee: 1n, secondSigned: false, version: 1, details: { kind: "transfer", recipients: [{ address: ME, amount: 5n }] } }) as never;
const data = (balance: bigint) => ({ wallets: [{ ref: { id: "w", name: "W", address: ME }, balance, info: { nonce: 0n } }], unreadable: [], validators: [], height: 1n }) as never;
const target = { id: "w", address: ME, rule: { direction: "both", minUnits: "1" } } as never;
const gate = { checked: () => true, settled: async () => {} };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

async function run(firstPage: HistoryPage, empty = 1, then: HistoryPage[] = []) {
  let pages: HistoryPage[] = [...Array<HistoryPage>(empty).fill(firstPage), ...then];
  const asked: number[] = [];
  const alerts: string[] = [];
  const reader = createAlertReader(async (_a, page) => { asked.push(page); return pages[page - 1] ?? { records: [], hasNext: false }; }, gate,
    { onAlerts: fresh => alerts.push(...fresh.map(a => a.key)), onError: () => {} });
  reader.update(data(10n), [target]);
  await settle();
  // One new transfer (id 100) arrives; pages 2 and 3 hold transfers that were there before the wallet was first read.
  pages = [{ records: [transfer(100)], hasNext: true }, { records: [transfer(50)], hasNext: true }, { records: [transfer(40)], hasNext: false }];
  const first = [...asked];
  reader.update(data(15n), [target]);
  await settle();
  reader.stop();
  return { alerts, first };
}

describe("alerts after a first read without transfers", () => {
  it("reports only the new transfer when the first page held one", async () => {
    expect((await run({ records: [transfer(50)], hasNext: true })).alerts).toEqual([`${H(100)}:w`]);
  });
  it("does not report older transfers when no page of the first read held one", async () => {
    expect((await run({ records: [], hasNext: true }, 8)).alerts).toEqual([`${H(100)}:w`]);
  });
  it("goes on to the first page that holds a transfer", async () => {
    const { alerts, first } = await run({ records: [], hasNext: true }, 1, [{ records: [transfer(50)], hasNext: true }]);
    expect(first).toEqual([1, 2]);
    expect(alerts).toEqual([`${H(100)}:w`]);
  });
});
