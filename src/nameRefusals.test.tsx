// @vitest-environment jsdom
// Names: what the page says and offers when the network does not take a name.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { NamesPage } from "./NamesPage";
import { toPqError } from "./pqKeys";
import { sentenceFor } from "./pqSentences";
import { testOperationScreen } from "./test/operationScreen";

afterEach(cleanup);

async function register(refusal: string) {
  const { props, command } = testOperationScreen({ kind: "name-register", operation: { name: "alder" } }, "testnet");
  props.operations.identity.mockResolvedValue({ name: null, vote: [], validator: false, nonce: 1n });
  const inner = command.getMockImplementation()!;
  command.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "id_signed_submit") throw toPqError({ code: "NotSent", message: "refused", details: { refusal } });
    return inner(name, args);
  });
  render(<NamesPage {...props} canSign height={40n} />);
  fireEvent.click(await screen.findByRole("button", { name: "Register a name" }));
  fireEvent.change(screen.getByPlaceholderText("e.g. everpine"), { target: { value: "alder" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign and send" }));
}

test("a taken name is said in words, and the page goes back to the form", async () => {
  await register("name_taken");
  expect(await screen.findByText("That name is already taken. Choose another name. Nothing was sent.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
  expect(await screen.findByPlaceholderText("e.g. everpine")).toBeTruthy();
});

test("a refusal that may pass later still offers to send again", async () => {
  await register("pool_disabled");
  expect(await screen.findByRole("button", { name: "Send again" })).toBeTruthy();
});

test("every refusal of a name has words", () => {
  for (const code of ["name_taken", "name_reserved", "name_banned", "name_forbidden_substring", "already_has_name"]) {
    expect(sentenceFor("NotSent", { refusal: code }, "send")).not.toContain(code);
  }
});
