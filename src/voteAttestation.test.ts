import { expect, test } from "vitest";
import { ChainError, HeartwoodReader } from "./shared/wallet-ops/heartwood";
import { errorText } from "./network";
import { RECORDED, RELAY_BASE, replay, type Call } from "./test/heartwoodReplay";
import { readVotingValidators } from "./validatorReads";
import { jailedVoteMessage, refusedVote, voteBlocked } from "./voteAttestation";

const roster = [
  { name: "alder", address: RECORDED.validators.validators[0].address },
  { name: "birch", address: RECORDED.validators.validators[1].address },
];
const names = ["alder", "birch"];

test("a named refusal or a selected address picks that validator, even if the directory now looks healthy", () => {
  for (const identity of ["birch", roster[1].address]) {
    expect(refusedVote(identity, names, roster)).toEqual({
      flagged: ["birch"],
      message: "birch has not confirmed it is online (no recent attestation), so the network does not accept votes for it right now. Remove it from your vote or try later.",
    });
  }
  expect(refusedVote(roster[1].address, names, []).message).toContain(roster[1].address);
});

test("a code-only refusal considers only signed entries, never guesses between candidates and ignores untrusted text", () => {
  const missing = [...roster, { name: "cedar", address: "third" }].map(item => ({ ...item, noAttestation: true }));
  expect(refusedVote(undefined, ["birch", "alder"], missing).flagged).toEqual(["birch", "alder"]);
  expect(refusedVote(undefined, ["birch"], roster).flagged).toEqual(["birch"]);
  expect(refusedVote(undefined, names, [roster[0], missing[1], missing[2]]).flagged).toEqual(["birch"]);
  for (const value of [undefined, "cedar", "alder\nanother", "tice1bad", {}]) {
    const result = refusedVote(value, names, roster);
    expect(result.flagged).toEqual([]);
    expect(result.message).toContain("did not identify which one");
  }
});

test("only active seats and entrants need a recent attestation, including after pagination", async () => {
  const row = (name: string, seated: boolean, round?: number) => ({
    name, address: name, status: "active", ranking: { round: 12, seated },
    attestation: round == null ? undefined : { round, software_version: "1.0" },
  });
  const { post, calls } = replay({
    "/validator/list": ({ body }: Call) => body.offset === 0 ? {
      validators: [row("alder", true), row("birch", true, 12), row("cedar", true, 11)], next_offset: 3,
    } : {
      validators: [
        { ...row("elm", false), attestation: null }, row("ash", false, 10), row("fir", true),
        { ...row("oak", true), status: "resigned_temporary" },
      ],
    },
    "/finality/validator": ({ body }: Call) => {
      const { address } = body.validator_identifier as { address: string };
      return { enforced: true, eligible: true, seated: ["alder", "ash"].includes(address),
        pending_change: address === "elm" ? { role: "entering" } : null };
    },
  });
  const reader = new HeartwoodReader({ relay: RELAY_BASE, indexer: null }, post);
  const validators = await readVotingValidators(reader);
  expect(validators.map(item => item.name)).toEqual(["alder", "birch", "cedar", "elm", "ash", "fir"]);
  expect(validators.filter(item => item.noAttestation).map(item => item.name)).toEqual(["alder", "elm", "ash"]);
  expect(calls.filter(call => call.route === "/validator/list")[1].body).toMatchObject({ status: ["active"], offset: 3 });
  expect(calls.filter(call => call.route === "/finality/validator")).toHaveLength(4);
});

test.each([{ enforced: false }, new Error("Unavailable")])("ranking is the fallback when seat data is unavailable", async seat => {
  const { post } = replay({
    "/validator/list": { validators: roster.map((item, index) => ({
      ...item, status: "active", ranking: { round: 12, seated: index === 0 }, attestation: null,
    })) },
    "/finality/validator": seat,
  });
  const validators = await readVotingValidators(new HeartwoodReader({ relay: RELAY_BASE, indexer: null }, post));
  expect(validators.map(item => item.noAttestation)).toEqual([true, false]);
});

const attested = (name: string) => ({ name, address: name, status: "active", ranking: { round: 12, seated: false }, attestation: { round: 12, software_version: "1.0" } });
const nameAt = (index: number) => [1000, 100, 10, 1].map(unit => "abcdefghij"[Math.floor(index / unit) % 10]).join("");
const readerFor = (post: ReturnType<typeof replay>["post"]) => new HeartwoodReader({ relay: RELAY_BASE, indexer: null }, post);
test("the relay vote verdict overrides the displayed attestation and skips seat lookups", async () => {
  const { post, calls } = replay({
    "/validator/list": { validators: [
      { ...attested("alder"), ranking: { round: 12, seated: true }, attestation: null, vote_offline: false },
      { ...attested("birch"), vote_offline: true },
    ] },
  });
  const candidates = await readVotingValidators(readerFor(post));
  expect(candidates.map(item => item.voteOffline)).toEqual([false, true]);
  expect(candidates.map(voteBlocked)).toEqual([false, true]);
  expect(calls.filter(call => call.route === "/validator/list")).toHaveLength(1);
  expect(calls.some(call => call.route === "/finality/validator")).toBe(false);
  expect(refusedVote(undefined, names, candidates).flagged).toEqual(["birch"]);
});

test("only validators without a boolean verdict use the seat fallback across pages", async () => {
  const { post, calls } = replay({
    "/validator/list": ({ body }: Call) => body.offset === 0 ? {
      validators: [{ ...attested("alder"), attestation: null, vote_offline: false }], next_offset: 1,
    } : { validators: [
      { ...attested("birch"), attestation: null },
      { ...attested("cedar"), attestation: null, vote_offline: "false" },
      { ...attested("elm"), attestation: null, vote_offline: true },
    ] },
    "/finality/validator": { enforced: true, eligible: true, seated: true },
  });
  const candidates = await readVotingValidators(readerFor(post));
  expect(candidates.map(voteBlocked)).toEqual([false, true, true, true]);
  expect(calls.filter(call => call.route === "/finality/validator").map(call => call.body.validator_identifier))
    .toEqual([{ address: "birch" }, { address: "cedar" }]);
});

const seat = (jailed: unknown = null) => ({ enforced: true, eligible: jailed === null, seated: true, seated_rank: 1, jailed, pending_change: null });
const seatCalls = (calls: Call[]) => calls.filter(call => call.route === "/finality/validator").map(call => (call.body.validator_identifier as { address: string }).address);

test("the seat data of the chosen validators alone is read, and says who is jailed", async () => {
  const listed = Array.from({ length: 70 }, (_, index) => ({ ...attested(nameAt(index)), vote_offline: index === 2 }));
  const chosen = listed.slice(0, 60).map(item => item.name);
  const { post, calls } = replay({
    "/validator/list": { validators: listed },
    "/finality/validator": ({ body }: Call) => {
      const { address } = body.validator_identifier as { address: string };
      return seat([nameAt(1), nameAt(59), nameAt(65)].includes(address) ? { until_round: 210, withheld_until_round: 131, evidence_height: 132 } : null);
    },
  });
  let running = 0;
  let most = 0;
  const counted: typeof post = async (...call) => {
    most = Math.max(most, running += 1);
    try { return await post(...call); } finally { running -= 1; }
  };
  const candidates = await readVotingValidators(readerFor(counted), [...chosen, "unlisted"]);
  expect(candidates).toHaveLength(70);
  expect(candidates.filter(item => item.jailedUntilRound !== undefined)).toEqual([nameAt(1), nameAt(59)].map(name => ({ name, address: name, voteOffline: false, jailedUntilRound: 210 })));
  expect(seatCalls(calls)).toEqual(chosen);
  expect(most).toBe(4);
  expect(candidates.filter(voteBlocked).map(item => item.name)).toEqual([nameAt(2)]);
});

test("a chosen validator without an attestation is asked for once, for its seat and its jail", async () => {
  const { post, calls } = replay({
    "/validator/list": { validators: [{ ...attested("alder"), attestation: null }, { ...attested("birch"), attestation: null }, attested("cedar")] },
    "/finality/validator": seat({ until_round: 210, withheld_until_round: 131, evidence_height: 132 }),
  });
  const candidates = await readVotingValidators(readerFor(post), ["alder", "cedar"]);
  expect(seatCalls(calls)).toEqual(["alder", "birch", "cedar"]);
  expect(candidates.map(voteBlocked)).toEqual([true, true, false]);
  expect(candidates.map(item => item.jailedUntilRound)).toEqual([210, 210, 210]);
});

test.each([{ enforced: false }, new Error("Unavailable"), { enforced: true, seated: true, eligible: false, jailed: "yes" }])("a relay that does not say who is jailed is asked four times and leaves it unsaid", async answer => {
  const listed = Array.from({ length: 20 }, (_, index) => ({ ...attested(nameAt(index)), vote_offline: false }));
  const { post, calls } = replay({ "/validator/list": { validators: listed }, "/finality/validator": answer });
  const candidates = await readVotingValidators(readerFor(post), listed.map(item => item.name));
  expect(seatCalls(calls)).toHaveLength(4);
  expect(jailedVoteMessage(candidates)).toBe("");
});

test("the note about jailed validators names each with its round", () => {
  const candidates = [{ ...roster[0], jailedUntilRound: 0 }, { ...roster[1] }, { name: "cedar", address: "third", jailedUntilRound: 12_000 }];
  expect(jailedVoteMessage(candidates)).toBe("alder is jailed until round 0. cedar is jailed until round 12,000. Until then they cannot be elected to a seat. The network still takes a vote for them.");
  expect(jailedVoteMessage(roster)).toBe("");
});

const stopped = async (post: ReturnType<typeof replay>["post"]) => {
  const error = await readVotingValidators(readerFor(post)).then(() => null, reason => reason);
  expect(error).toBeInstanceOf(ChainError);
  expect(errorText(error, "Could not read the voting rules and validators.")).toContain("validator list does not end");
};

test("a relay that keeps pointing on from an empty page is refused after one repeat, not read forever", async () => {
  const { post, calls } = replay({ "/validator/list": ({ body }: Call) => ({ validators: [], next_offset: (body.offset as number) + 1 }) });
  await stopped(post);
  expect(calls.filter(call => call.route === "/validator/list")).toHaveLength(1);
});

test("a page that adds no new name but points on ends the read with the message", async () => {
  const { post, calls } = replay({ "/validator/list": ({ body }: Call) => ({ validators: [attested("alder")], next_offset: (body.offset as number) + 1 }) });
  await stopped(post);
  expect(calls.filter(call => call.route === "/validator/list")).toHaveLength(2);
});

test("a cursor that does not move forward is refused", async () => {
  const { post } = replay({ "/validator/list": { validators: [attested("alder")], next_offset: 0 } });
  await stopped(post);
});

test("a page longer than the asked limit is refused", async () => {
  const { post } = replay({ "/validator/list": { validators: Array.from({ length: 101 }, (_, index) => attested(nameAt(index))) } });
  await stopped(post);
});

test("a relay with endless distinct names stops at the cap with a bounded number of requests", async () => {
  const { post, calls } = replay({ "/validator/list": ({ body }: Call) => {
    const offset = body.offset as number;
    return { validators: Array.from({ length: 100 }, (_, index) => attested(nameAt(offset + index))), next_offset: offset + 100 };
  } });
  await stopped(post);
  expect(calls.filter(call => call.route === "/validator/list").length).toBeLessThanOrEqual(21);
});

test("a repeated name keeps its first entry and a long honest list is read to its end", async () => {
  const { post, calls } = replay({ "/validator/list": ({ body }: Call) => {
    const offset = body.offset as number;
    const page = Array.from({ length: 100 }, (_, index) => attested(nameAt(offset + index)));
    return offset >= 1000
      ? { validators: [{ ...attested(nameAt(0)), address: "other" }, ...page.slice(0, 49)] }
      : { validators: page, next_offset: offset + 100 };
  } });
  const validators = await readVotingValidators(readerFor(post));
  expect(validators).toHaveLength(1049);
  expect(validators.filter(item => item.address === "other")).toHaveLength(0);
  expect(calls.filter(call => call.route === "/validator/list")).toHaveLength(11);
});
