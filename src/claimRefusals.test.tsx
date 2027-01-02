// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { NamesPage } from "./NamesPage";
import { BurnPage } from "./BurnPage";
import { pqErrorText, toPqError } from "./pqKeys";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const identity = { name: null, vote: [], validator: false, nonce: 0n };

function refuse(command: ReturnType<typeof testOperationScreen>["command"], code: string) {
  const run = command.getMockImplementation()!;
  command.mockImplementation(async (name, args) => {
    if (name === "id_signed_submit") throw toPqError({ code: "NotSent", details: { refusal: code } }, "send");
    return run(name, args);
  });
}

test.each([
  ["authorization_expired", "This permission has expired. Ask for a new permission."],
  ["stale_authorization", "The holder’s account has changed. Ask for a new permission."],
  ["not_holder", "hold"],
  ["holder_was_validator", "validator"],
] as const)("a claim the node refuses as %s: words, and no Send again", async (code, words) => {
  const permission = { name: "alder", holder: "claimant address", holderNonce: "1", expiry: 20 };
  const { props, command } = testOperationScreen({ kind: "name-claim", operation: permission });
  props.operations.identity.mockResolvedValue(identity);
  refuse(command, code);
  render(<NamesPage {...props} canSign />);
  fireEvent.click(await screen.findByRole("button", { name: "Claim a name" }));
  fireEvent.change(screen.getByLabelText("Signed permission"), { target: { value: JSON.stringify({ ...permission, claimant: FUNDED_ADDRESS, signature: "fixture" }) } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign and send" }));
  const text = (await screen.findByRole("alert")).textContent!;
  expect(text).not.toContain(code);
  expect(text).toContain(words);
  expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
});

test("account keys that changed during the review: words, and no Send again", async () => {
  const { props, command } = testOperationScreen({ kind: "burn", operation: { amount: "1000000000000000000" } });
  refuse(command, "witness_members");
  render(<BurnPage {...props} />);
  fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign and send" }));
  const text = (await screen.findByRole("alert")).textContent!;
  expect(text).not.toContain("witness_members");
  expect(text).toContain("keys");
  expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
});

test("a take whose maker does not hold what the offer gives: words, not the code", () => {
  const text = pqErrorText(toPqError({ code: "NotSent", details: { refusal: "maker_insufficient_balance" } }, "send"), "");
  expect(text).not.toContain("maker_insufficient_balance");
  expect(text).toContain("The maker does not hold");
});
