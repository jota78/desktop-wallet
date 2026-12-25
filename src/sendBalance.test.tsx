// @vitest-environment jsdom
// Send: an amount above the balance is refused before signing, and "Edit details" keeps the warning of an unanswered send.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Network } from "./chainTypes";
import { clearSendForm } from "./sendForm";
import { PqSendFlow } from "./PqSendFlow";
import { lockAll } from "./keys";
import type { NetworkSetting } from "./network";
import { lockAllPq } from "./pqKeys";
import { MAY_HAVE_BEEN_RECEIVED } from "./pqSentences";
import { forgetUnresolved, unresolvedSend } from "./shared/wallet-ops/transferSession";
import type { WalletReference } from "./storage";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock("./afterPaint", () => ({ afterPaint: () => Promise.resolve() }));
const chain = vi.hoisted(() => ({ history: vi.fn(async () => ({ entries: [] as { id: string; height: number; finalized: boolean | null }[], total: 0, nextOffset: null })) }));
vi.mock("./heartwoodNetwork", async original => ({ ...await original<typeof import("./heartwoodNetwork")>(), heartwoodOf: () => ({ config: { hrp: "tice" }, reader: { history: chain.history } }) }));

const OWN = "tice1t570a4fs7epum2rqszxp76xtpuza7s6xsv433rgyt787mg7qw5aspxxkr5";
const FIRST = "tice1a6tx5cs3yja4fnf2tya27kkkrn65f0yy6a3gjq9rxve2y2uvyzzs4j38de";
const SETTING: NetworkSetting = { kind: "custom", relay: "http://127.0.0.1:27669/api", chainId: "27668", nethash: "ab".repeat(32) };
const CHAIN = { chainId: "27668", genesisHash: "ab".repeat(32) };
const FLOOR = "40375000000000000";
const net = { token: { symbol: "ROOT", decimals: 18 } } as unknown as Network;
const WALLET: WalletReference = { id: "wallet", name: "Main", kind: "phrase", address: OWN, index: 0, createdAt: "2026-01-01" };
const ONE_ROOT = 10n ** 18n;

type Output = { address: string; amount: string };
let calls: string[] = [];
let drafts = new Map<number, { id: string }>();
let signedFor = new Map<number, string>();
let counter = 1;
let keys = new Set<number>();
let submit: (() => Promise<unknown>)[] = [];
const refuse = (code: string, details: Record<string, unknown> = {}, message = "plugin said so") => Promise.reject({ code, message, details });
const hash = (n: number) => n.toString(16).padStart(64, "0");
function format(units: string): string {
  const padded = units.padStart(19, "0");
  const whole = padded.slice(0, -18), fraction = padded.slice(-18).replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}
function fake(command: string, args: Record<string, unknown>): Promise<unknown> {
  const name = command.replace("plugin:iceroot|", "");
  calls.push(name);
  switch (name) {
    case "vault_unlock_wallet": { const key = counter++; keys.add(key); return Promise.resolve({ key, address: OWN, publicKey: "cd".repeat(8) }); }
    case "wallet_lock": keys.clear(); drafts.clear(); signedFor.clear(); return Promise.resolve(1);
    case "id_key_release": keys.delete(args["key"] as number); return Promise.resolve(null);
    case "id_link_open": return Promise.resolve({ link: 1, network: "devnet", chainId: "27668", genesisHash: "ab".repeat(32), hrp: "tice", token: { symbol: "ROOT", decimals: 18 }, pinned: true });
    case "id_link_close": return Promise.resolve(null);
    case "id_amount_parse": {
      const match = /^(\d+)(?:\.(\d{1,18}))?$/.exec(args["text"] as string);
      if (!match) return refuse("InvalidAmount", { reason: "format" });
      const units = BigInt(match[1]!) * ONE_ROOT + BigInt((match[2] ?? "").padEnd(18, "0"));
      return Promise.resolve({ baseUnits: units.toString(), display: format(units.toString()) });
    }
    case "id_amount_format": return Promise.resolve(format(args["baseUnits"] as string));
    case "id_draft_transfer": {
      if (!keys.has(args["key"] as number)) return refuse("KeyReleased");
      const number = counter++;
      const outputs = JSON.parse(args["outputs"] as string) as Output[];
      const memo = (args["memo"] as string | null) ?? "";
      drafts.set(number, { id: hash(number) });
      return Promise.resolve({ draft: number, preview: JSON.stringify({ id: hash(number), kind: "transfer", sender: OWN, nonce: "7", fee: FLOOR, feeFloor: FLOOR, memo, operation: { outputs }, network: "devnet", chainId: "27668", genesisHash: "ab".repeat(32) }) });
    }
    case "id_draft_sign": {
      const draft = drafts.get(args["draft"] as number);
      if (!draft) return refuse("KeyReleased");
      drafts.delete(args["draft"] as number);
      const signed = counter++; signedFor.set(signed, draft.id);
      return Promise.resolve({ signed, id: draft.id, summary: "{}" });
    }
    case "id_draft_release": drafts.delete(args["draft"] as number); return Promise.resolve(null);
    case "id_signed_submit": {
      const next = submit.shift();
      if (next) return next();
      const id = signedFor.get(args["signed"] as number);
      signedFor.delete(args["signed"] as number);
      return Promise.resolve({ id, broadcast: true });
    }
    case "id_signed_release": signedFor.delete(args["signed"] as number); return Promise.resolve(null);
    default: return refuse("InvalidArgument", {}, `no command ${name}`);
  }
}
const count = (name: string) => calls.filter(call => call === name).length;

beforeEach(() => {
  clearSendForm(); forgetUnresolved();
  calls = []; drafts = new Map(); signedFor = new Map(); counter = 1; keys = new Set(); submit = [];
  native.invoke.mockReset(); native.invoke.mockImplementation(fake);
  lockAllPq();
  calls = [];
});
afterEach(() => { cleanup(); lockAll(); });

/** The Send page of a wallet that holds exactly 1 ROOT, as the page's own balance line and a fresh read both say. */
function mountWithOneRoot(privateMode = false) {
  const balance = vi.fn(async () => ONE_ROOT);
  render(<PqSendFlow profileId="profile" selected={WALLET} contacts={[]} privateMode={privateMode} net={net} setting={SETTING}
    balance={ONE_ROOT} height={10n} operations={{ assetBalances: async () => [], balance }} onChanged={async () => {}} onExit={() => {}} />);
  return balance;
}
const fill = (recipient: string, amount: string) => {
  fireEvent.change(screen.getByLabelText("Recipient address"), { target: { value: recipient } });
  fireEvent.change(screen.getByLabelText("Amount in ROOT"), { target: { value: amount } });
};
const settle = () => new Promise(resolve => setTimeout(resolve, 150));

test("a typed amount the balance covers is reviewed, signed and sent", async () => {
  mountWithOneRoot();
  fill(FIRST, "0.5");
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByLabelText("What you sign");
  fireEvent.click(screen.getByRole("button", { name: "Sign and send" }));
  await waitFor(() => expect(count("id_signed_submit")).toBe(1));
});

test("Max refuses a balance that does not cover the fee before anything is signed", async () => {
  const balance = mountWithOneRoot();
  balance.mockResolvedValue(BigInt(FLOOR));
  fill(FIRST, "");
  fireEvent.click(screen.getByRole("button", { name: "Max" }));
  expect((await screen.findByRole("alert")).textContent).toContain("does not cover");
  expect(count("id_draft_sign")).toBe(0);
});

test("5 ROOT typed in a wallet that holds 1 ROOT is refused before it is signed", async () => {
  mountWithOneRoot();
  expect(document.body.textContent).toContain("1 ROOT available");
  fill(FIRST, "5");
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  expect((await screen.findByRole("alert")).textContent).toBe("This account holds 1 ROOT, which does not cover 5 ROOT and the network fee of 0.040375 ROOT. Nothing was signed.");
  expect(screen.queryByLabelText("What you sign")).toBeNull();
  expect(count("id_draft_sign")).toBe(0);
  expect(count("id_draft_release")).toBe(1);
});

test("with the balances hidden the refusal does not show the balance", async () => {
  mountWithOneRoot(true);
  fill(FIRST, "5");
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  expect((await screen.findByRole("alert")).textContent).toBe("This account holds •••• ROOT, which does not cover 5 ROOT and the network fee of 0.040375 ROOT. Nothing was signed.");
});

test("a balance that cannot be read leaves the judgment to the network", async () => {
  const balance = mountWithOneRoot();
  balance.mockRejectedValue(new Error("no answer"));
  fill(FIRST, "5");
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  expect(await screen.findByLabelText("What you sign")).toBeTruthy();
});

async function timeoutThenDoNotSend() {
  submit = [() => refuse("Timeout", {}, "no answer")];
  mountWithOneRoot();
  fill(FIRST, "0.5");
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByLabelText("What you sign");
  fireEvent.click(screen.getByRole("button", { name: "Sign and send" }));
  await screen.findByText(/The node did not answer/);
  fireEvent.click(screen.getByRole("button", { name: "Do not send" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(MAY_HAVE_BEEN_RECEIVED));
}

test("after an unanswered send, the details and the next review keep the warning", async () => {
  await timeoutThenDoNotSend();
  expect(unresolvedSend(OWN, CHAIN)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByLabelText("What you sign");
  expect(screen.getByRole("alert").textContent).toBe(MAY_HAVE_BEEN_RECEIVED);
});

test("Edit details on that review keeps the warning on the details", async () => {
  await timeoutThenDoNotSend();
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByLabelText("What you sign");
  fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
  await waitFor(() => expect(screen.queryByLabelText("What you sign")).toBeNull());
  await settle();
  expect(unresolvedSend(OWN, CHAIN)).toBeDefined();
  expect(screen.queryByRole("alert")?.textContent ?? "(no warning)").toBe(MAY_HAVE_BEEN_RECEIVED);
});
