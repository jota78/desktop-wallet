// @vitest-environment jsdom
// A selected validator resigns while the vote draft is open: the relay's active list no longer has it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { testOperationScreen } from "./test/operationScreen";
import { VotePage } from "./VotePage";

afterEach(cleanup);
const entries = [{ validator: "alder", basisPoints: 5000 }, { validator: "balsam", basisPoints: 5000 }];
const validators = [...entries.map(entry => entry.validator), "cedar"].map(name => ({ name, address: `address of ${name}` }));
const options = { rules: { minEntries: 2, maxEntries: 3, maxBasisPointsPerValidator: 5000 }, validators, identity: { vote: [], canVote: true } };

test("a validator that left the list is named, and the way out is offered", async () => {
  const flow = testOperationScreen({ kind: "vote", operation: { entries } });
  flow.props.operations.votingOptions.mockResolvedValue(options);
  flow.props.operations.votingValidators.mockResolvedValue(validators.filter(item => item.name !== "balsam"));
  render(<VotePage {...flow.props} canSign />);
  fireEvent.click(await screen.findByRole("checkbox", { name: /^alder/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^balsam/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  const review = within(await screen.findByLabelText("What you sign"));
  const first = review.getByRole("alert").textContent;
  for (let press = 0; press < 3; press++) {
    await act(async () => fireEvent.click(review.getByRole("button", { name: "Check again" })));
    await waitFor(() => expect(screen.queryByText(/Checking validator attestations/)).toBeNull());
  }
  const later = review.getByRole("alert").textContent;
  fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
  expect(await screen.findByRole("checkbox", { name: /^balsam/ })).toBeTruthy();
  expect(first).toContain("balsam");
  expect(later).toContain("balsam");
});

test("a failed read of the validators names nobody", async () => {
  const flow = testOperationScreen({ kind: "vote", operation: { entries } });
  flow.props.operations.votingOptions.mockResolvedValue(options);
  flow.props.operations.votingValidators.mockRejectedValue(new Error("offline"));
  render(<VotePage {...flow.props} canSign />);
  fireEvent.click(await screen.findByRole("checkbox", { name: /^alder/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^balsam/ }));
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  const alert = within(await screen.findByLabelText("What you sign")).getByRole("alert").textContent;
  expect(alert).toContain("Could not verify every selected validator.");
  expect(alert).not.toMatch(/alder|balsam/);
});
