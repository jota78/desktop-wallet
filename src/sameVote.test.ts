import { expect, test } from "vitest";
import { sameVote } from "./voteAttestation";

test("two votes are the same whatever their order, and differ by a share or a validator", () => {
  const vote = [{ validator: "a", basisPoints: 6000 }, { validator: "b", basisPoints: 4000 }];
  expect(sameVote(vote, [...vote].reverse())).toBe(true);
  expect(sameVote(vote, [vote[0]!, { validator: "b", basisPoints: 3000 }])).toBe(false);
  expect(sameVote(vote, [vote[0]!, { validator: "c", basisPoints: 4000 }])).toBe(false);
  expect(sameVote(vote, vote.slice(0, 1))).toBe(false);
});
