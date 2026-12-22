// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NetworkFlow } from "./NetworkFlow";
import type { NetworkSetting } from "./network";
import type { SelectableNetwork } from "./networks";

vi.mock("./heartwood", async original => ({ ...await original<typeof import("./heartwood")>(), nodePost: vi.fn(async () => { throw new Error("offline"); }) }));
afterEach(cleanup);

const OWN = { kind: "custom", relay: "http://192.168.1.5:9000/api", indexer: "http://192.168.1.5:9100/api" } as NetworkSetting;
const DEVNET = { kind: "custom", relay: "https://api-devnet.iceroot.com/api", indexer: "https://api-devnet.iceroot.com/indexer/api" } as NetworkSetting;

function open(current: NetworkSetting, devMode: boolean, initialChoice?: SelectableNetwork) {
  render(<NetworkFlow current={current} devMode={devMode} {...(initialChoice ? { initialChoice } : {})} onSwitch={vi.fn()} onExit={vi.fn()} />);
}
const choose = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const node = () => screen.getByLabelText<HTMLInputElement>(/^Node address/);
const indexer = () => screen.getByLabelText<HTMLInputElement>(/^Indexer address/);

test.each([["Settings", undefined], ["the network menu", "custom"]] as const)("Custom opened from %s keeps the saved indexer beside the saved node", (_from, initialChoice) => {
  open(OWN, true, initialChoice);
  choose(/^Custom/);
  expect([node().value, indexer().value]).toEqual(["192.168.1.5:9000", "192.168.1.5:9100"]);
});

test("the saved indexer goes only with the saved node", () => {
  open(OWN, true);
  choose(/^Custom/);
  fireEvent.change(node(), { target: { value: "10.0.0.9:9000" } });
  choose(/^Devnet/);
  choose(/^Custom/);
  expect([node().value, indexer().value]).toEqual(["10.0.0.9:9000", ""]);
  fireEvent.change(node(), { target: { value: "192.168.1.5:9000" } });
  choose(/^Testnet/);
  choose(/^Custom/);
  expect(indexer().value).toBe("192.168.1.5:9100");
  // Pressing Custom again leaves what the holder typed.
  fireEvent.change(indexer(), { target: { value: "" } });
  choose(/^Custom/);
  expect(indexer().value).toBe("");
});

test("a profile without an indexer of its own gets none", () => {
  open(DEVNET, true);
  choose(/^Custom/);
  expect(indexer().value).toBe("");
  cleanup();
  open({ kind: "custom", relay: OWN.relay } as NetworkSetting, true);
  choose(/^Custom/);
  expect([node().value, indexer().value]).toEqual(["192.168.1.5:9000", ""]);
});

test.each([
  ["its own node, Dev mode off", OWN, false, true],
  ["its own node, Dev mode on", OWN, true, false],
  ["Devnet, Dev mode off", DEVNET, false, false],
  ["Testnet, Dev mode off", { kind: "testnet", relay: "https://api-testnet.iceroot.com/api" } as NetworkSetting, false, false],
] as const)("a profile on %s is told where Custom went only when it needs to know", (_name, current, devMode, told) => {
  open(current, devMode);
  const note = screen.queryByText(/turn on Dev mode/);
  expect(!!note).toBe(told);
  if (note) expect(note.textContent).toContain("192.168.1.5:9000");
});
