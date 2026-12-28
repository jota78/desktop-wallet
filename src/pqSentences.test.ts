import { expect, test } from "vitest";
import { keepUncertainty, MAY_HAVE_BEEN_RECEIVED, sentenceFor } from "./pqSentences";

test("a refusal after an unanswered try loses its claim that nothing was sent and keeps the uncertainty", () => {
  expect(keepUncertainty("The network's waiting list is full right now. Nothing was sent. Try again in a moment.", true)).toBe(`The network's waiting list is full right now. Try again in a moment. ${MAY_HAVE_BEEN_RECEIVED}`);
  expect(keepUncertainty("The network did not take the transaction. Nothing was sent.", true)).toBe(`The network did not take the transaction. ${MAY_HAVE_BEEN_RECEIVED}`);
  expect(keepUncertainty(MAY_HAVE_BEEN_RECEIVED, true)).toBe(MAY_HAVE_BEEN_RECEIVED);
});

test("without an earlier unanswered try the sentence is unchanged", () => {
  expect(keepUncertainty("The network did not take the transaction. Nothing was sent.", false)).toBe("The network did not take the transaction. Nothing was sent.");
});

test("the keys page and a waiting claim get the words of their own case", () => {
  expect(sentenceFor("BuildRefused", { problem: "missing-signers" }, "send")).toBe("The keys held do not sign this account. Unlock the wallets that hold them.");
  const waiting = sentenceFor("NotSent", { refusal: "escrow_claim_pending" }, "send");
  expect(waiting).toContain("A claim pays the recipient of the lock");
  expect(waiting).not.toContain("Try again after it is in a block");
});
