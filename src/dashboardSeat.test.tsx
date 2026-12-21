// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeAll, expect, test } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Network, ValidatorInfo } from "./chainTypes";
import { ValidatorDashboard } from "./ValidatorDashboard";
import recorded from "./test/validator-answers.json";
import { recordedAddresses, recordedNetwork } from "./test/replay";
import {
  ReadQueue, readFinalizedHeight, readMissedSlots, readReliability, readRewardTiers, readRounds, readSeat, readSharing, readTerms, readValidatorRecord, readVoters,
  type ValidatorReads,
} from "./validatorReads";
import { loadWalletData, type WalletData, type WalletView } from "./walletData";
import type { WalletReference } from "./storage";

type Json = Record<string, unknown>;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

let net: Network;
let ref: WalletReference;
let data: WalletData;
let first: ValidatorInfo;
beforeAll(async () => {
  ({ net } = await recordedNetwork());
  const [, address] = recordedAddresses();
  ref = { id: "wallet", name: "Main", kind: "watch", address, createdAt: "2026-01-01" };
  data = await loadWalletData(net, [ref]);
  [first] = data.validators;
});
afterEach(cleanup);
const TIP = Date.UTC(2026, 11, 11, 12);
function asValidator(): WalletData {
  const withName: WalletData = { ...data, wallets: data.wallets.map((view): WalletView => ({ ...view, info: { ...view.info, validatorName: first.name } })) };
  return { ...withName, validators: data.validators.map(each => each.name === first.name ? { ...each, address: data.wallets[0]!.info.address } : each) };
}
function reads(overrides: Partial<ValidatorReads> = {}): ValidatorReads {
  const stamp = { height: 600, timeMs: TIP };
  return {
    queue: new ReadQueue(async () => {}),
    record: async () => readValidatorRecord(clone(recorded.seated.record) as Json),
    seat: async () => readSeat(clone(recorded.seated.seat) as Json),
    rewardTiers: async () => readRewardTiers(clone(recorded.configuration) as Json),
    finalizedHeight: async () => readFinalizedHeight(clone(recorded.status) as Json),
    blockTime: async () => TIP - 60_000,
    rewardBlocks: async () => ({ blocks: [], total: 0, stamp }),
    reliability: async () => readReliability(clone(recorded.seated.reliability) as Json),
    missedSlots: async () => readMissedSlots(clone(recorded.seated.missed) as Json),
    rounds: async () => readRounds(clone(recorded.seated.rounds) as Json),
    voters: async () => readVoters(clone(recorded.seated.voters) as Json),
    terms: async () => readTerms(clone(recorded.seated.terms) as Json),
    sharing: async () => readSharing(clone(recorded.seated.sharing) as Json),
    ...overrides,
  };
}
let nextKey = 0;
const show = (given: ValidatorReads) => render(createElement(ValidatorDashboard, { net, data: asValidator(), selectedWalletId: ref.id, onSelectWallet: () => {}, hideBalances: false, selected: ref, reads: given, cacheKey: `seat:${nextKey += 1}`, onProfile: () => {} }));
const facts = () => Object.fromEntries([...document.querySelectorAll("dl.flow-facts > div")].map(row => [row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent]));

test("the dashboard reads the seat with enforced finality", async () => {
  show(reads());
  await waitFor(() => expect(facts()["Seat"]).toBe("Holds a seat"));
});

test("the dashboard gives the seat by rank on a network without enforced finality", async () => {
  // api.md 4.24: on a network that does not enforce finality the answer is the stamp and `enforced: false`, "not an error".
  const answer = { block_identifier: (recorded.seated.seat as Json)["block_identifier"], timestamp: (recorded.seated.seat as Json)["timestamp"], enforced: false };
  show(reads({ seat: async () => readSeat(clone(answer) as Json) }));
  await screen.findByRole("heading", { name: "Overview" });
  await waitFor(() => expect(facts()["Seat"]).not.toBe("Reading seat status…"));
  expect(facts()["Seat"]).toBe("Holds a seat by its rank");
  expect(screen.queryByText("The network’s round roster is unavailable.")).toBeNull();
});
