// @vitest-environment jsdom
// Names: what a claimant is told when the pasted permission is of no use, and which new holder a permission is signed for.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { NamesPage } from "./NamesPage";
import { toPqError } from "./pqKeys";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";

afterEach(cleanup);

const holder = "tice1holderofthename";
const permission = { name: "alder", holder, holderNonce: "1", expiry: 20 };
const signed = JSON.stringify({ ...permission, claimant: FUNDED_ADDRESS, signature: "fixture" });

async function claim(refusal: Record<string, unknown> | null) {
  const { props, command } = testOperationScreen({ kind: "name-claim", operation: permission }, "testnet");
  props.operations.identity.mockResolvedValue({ name: null, vote: [], validator: false, nonce: 0n });
  if (refusal) {
    const inner = command.getMockImplementation()!;
    command.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      // What the plugin answers (tauri-plugin-iceroot id.rs draft_name_claim, iceroot-sdk-bindings id/error.rs build_details).
      if (name === "id_draft_name_claim") throw toPqError({ code: "BuildRefused", message: "the build was refused", details: refusal });
      return inner(name, args);
    });
  }
  render(<NamesPage {...props} canSign height={40n} />);
  fireEvent.click(await screen.findByRole("button", { name: "Claim a name" }));
  fireEvent.change(screen.getByLabelText("Signed permission"), { target: { value: signed } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
}

test("a permission the plugin accepts reaches the review", async () => {
  await claim(null);
  expect(await screen.findByRole("button", { name: "Sign and send" })).toBeTruthy();
});

test.each([
  ["the holder has sent a transaction since", { problem: "stale-authorization", holderNonce: "1", current: "2" }, /no longer valid.*new one/],
  ["its expiry block has passed", { problem: "authorization-expired", expiry: 20, height: "41" }, /has expired.*new one/],
  ["this account has sent a transaction", { problem: "claim-not-first" }, /first transaction/],
])("a claim that cannot be built because %s says so", async (_why, refusal, words) => {
  await claim(refusal);
  expect((await screen.findByRole("alert")).textContent).toMatch(words);
});

test("a permission is not signed for an account that has already sent a transaction", async () => {
  const claimant = "tice1claimantthathasalreadysentatransaction";
  const { props, command } = testOperationScreen({ kind: "name-authorization", name: "alder", holder: FUNDED_ADDRESS, claimant, holderNonce: "1", expiry: 30 });
  props.operations.identity.mockResolvedValue({ name: "alder", vote: [], validator: false, nonce: 1n });
  props.operations.accountNonces.mockImplementation(async (address?: string) => address === claimant ? { nonce: 7n, mempoolNonce: 7n } : { nonce: 1n, mempoolNonce: 1n });
  render(<NamesPage {...props} canSign height={20n} />);
  fireEvent.click(await screen.findByRole("button", { name: "Give permission to claim a name" }));
  fireEvent.change(screen.getByLabelText("New holder address"), { target: { value: claimant } });
  fireEvent.change(screen.getByLabelText("Expiry block"), { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Review permission" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign permission" }));
  expect(await screen.findByText(/already sent a transaction, so it can no longer claim a name/)).toBeTruthy();
  expect(command.mock.calls.map(call => call[0])).not.toContain("id_name_authorization_sign");
});
