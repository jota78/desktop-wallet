// @vitest-environment jsdom
// The full Activity page (reached from "View activity" after a transaction) lays out its three figures and its
// Sent / Received tabs with the same classes as the Activity tab of a wallet, and the sizes those classes give
// do not depend on container query units: a WebKit that does not read `cqi` drops a declaration that uses it,
// and without a plain size declared first the figures ran together and the tabs lost their spacing.

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { WalletActivity } from "./WalletPages";
import { recordedHistories, recordedNetwork } from "./test/replay";
import { loadWalletData } from "./walletData";

/** The part of Node's `fs` module used here (the project has no Node types). */
interface NodeFs {
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(path: URL, options: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
}
// Imported by a name held in a variable, which the type checker accepts without type declarations.
const fsModule: string = "node:fs";
const fs: NodeFs = await import(/* @vite-ignore */ fsModule);
/** The src directory, which holds this file. Built from a variable: Vite rewrites a literal one. */
const here: string = "./";
const sheet = (file: string) => fs.readFileSync(new URL(file, new URL(here, import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function render_(props: { embedded?: boolean }) {
  const { net } = await recordedNetwork();
  const [address] = recordedHistories();
  const data = await loadWalletData(net, [{ id: "me", name: "Watched", address }]);
  const view = render(<WalletActivity net={net} data={data} selectedWalletId="me" onSelectWallet={vi.fn()} {...props} />);
  await screen.findAllByText(/Received|Sent/);
  return view.container;
}

test("the full Activity page has the figures and the tabs the stylesheet lays out", async () => {
  const page = await render_({});
  const root = page.querySelector(".wt-history");
  expect(root).not.toBeNull();
  const stats = root!.querySelector(":scope > dl.wt-stats");
  expect(Array.from(stats!.querySelectorAll(":scope > div"), item => item.querySelector("dt")?.textContent))
    .toEqual(["Available balance", "Transactions on page", "Pending"]);
  for (const item of Array.from(stats!.children)) expect(item.querySelectorAll(":scope > dt, :scope > dd")).toHaveLength(2);
  const tabs = root!.querySelector(".wt-history-body.panel > .wt-toolbar > .wt-tabs");
  expect(tabs?.getAttribute("role")).toBe("group");
  expect(Array.from(tabs!.querySelectorAll(":scope > button"), button => button.textContent?.replace(/\d+$/, "").trim()))
    .toEqual(["All activity", "Sent", "Received"]);
  expect(Array.from(tabs!.querySelectorAll("button"), button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
});

test("the Activity tab of a wallet uses the same tabs and leaves the figures to the wallet page", async () => {
  const tab = await render_({ embedded: true });
  expect(tab.querySelector(".wt-stats")).toBeNull();
  expect(tab.querySelectorAll(".wt-toolbar > .wt-tabs > button")).toHaveLength(3);
});

type Rule = { prelude: string[]; declarations: [string, string][] };

/** The style rules of a sheet with the at-rules around each one; only the blocks that hold declarations are kept. */
function rules(text: string): Rule[] {
  const found: Rule[] = [];
  const stack: { prelude: string; body: string }[] = [];
  let word = "";
  for (const character of text) {
    if (character === "{") { stack.push({ prelude: word.trim(), body: "" }); word = ""; }
    else if (character === "}") {
      const closed = stack.pop()!;
      const body = closed.body + word;
      word = "";
      const declarations = body.split(";").map(part => part.trim()).filter(part => /^[-\w]+\s*:/.test(part))
        .map(part => [part.slice(0, part.indexOf(":")).trim(), part.slice(part.indexOf(":") + 1).trim()] as [string, string]);
      if (declarations.length) found.push({ prelude: [...stack.map(open => open.prelude), closed.prelude], declarations });
    } else word += character;
  }
  return found;
}

const usesContainerUnit = (value: string) => /\d\s*cq(?:i|w|h|b|min|max)\b/.test(value);
const isGuard = (text: string) => /^@supports\s*\(\s*width\s*:\s*1cqi\s*\)/.test(text);

/** Every stylesheet of the app, found by walking the src folder (test fixtures excluded). */
function stylesheets(folder = ""): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(new URL(folder, new URL(here, import.meta.url)), { withFileTypes: true })) {
    if (entry.isDirectory()) { if (entry.name !== "test") found.push(...stylesheets(`${folder}${entry.name}/`)); }
    else if (entry.name.endsWith(".css")) found.push(`${folder}${entry.name}`);
  }
  return found.sort();
}
const sheets = stylesheets();

test("the guard looks at every stylesheet of the app", () => {
  expect(sheets.length).toBeGreaterThan(25);
  for (const file of ["names.css", "vote-review.css", "wallet-vote-split.css", "workspace.css", "styles.css", "wallet-tables.css", "validator-table.css"]) expect(sheets).toContain(file);
});

// A WebKit that does not read container query units drops a declaration that uses one, so a size given in them sits only
// inside a @supports for the unit; even inside @container, whose own support does not say the unit is read.
test.each(sheets)("%s sets a size in a container query unit only where the unit is read", file => {
  const unguarded: string[] = [];
  for (const { prelude, declarations } of rules(sheet(file))) {
    if (prelude.some(isGuard)) continue;
    for (const [property, value] of declarations) if (usesContainerUnit(value)) unguarded.push(`${prelude.join(" { ")} { ${property}: ${value} }`);
  }
  expect(unguarded).toEqual([]);
});

// A minifier keeps only the last of two declarations of one property, so a plain size written just before a cqi one
// would be lost from the built sheet: the plain size is the rule's own and the cqi one is a later @supports rule that
// sits right after it (so the rules between them cannot be overridden by it).
test.each(sheets)("%s has a plain size for each size it gives in a container query unit", file => {
  const all = rules(sheet(file));
  for (const rule of all.filter(other => other.prelude.some(isGuard))) {
    const outer = rule.prelude.filter(text => !isGuard(text));
    for (const [property] of rule.declarations.filter(([, value]) => usesContainerUnit(value))) {
      const base = all.find(other => other !== rule && !other.prelude.some(isGuard) && other.prelude.join("|") === outer.join("|")
        && other.declarations.some(([name, value]) => (name === property || (name === "font" && property.startsWith("font-"))) && !usesContainerUnit(value)));
      expect(base, `${outer.join(" { ")} { ${property} }`).toBeDefined();
    }
  }
});

test("the guarded sizes of the app are not all in one sheet", () => {
  const guarded = sheets.filter(file => rules(sheet(file)).some(rule => rule.prelude.some(isGuard)));
  expect(guarded).toEqual(expect.arrayContaining(["names.css", "vote-review.css", "wallet-vote-split.css", "workspace.css", "styles.css", "wallet-tables.css", "validator-table.css"]));
});

test("the guard finds a size in a container query unit that is not inside @supports", () => {
  const text = ".a { width: clamp(1px, 2cqi, 3px); } @container (max-width: 5px) { .b { font-size: 4cqi; } .c { margin: 0; } } @supports (width: 1cqi) { .d { --x: 3cqi; } }";
  const found = rules(text).filter(({ prelude }) => !prelude.some(isGuard)).filter(({ declarations }) => declarations.some(([, value]) => usesContainerUnit(value)));
  expect(found.map(rule => rule.prelude)).toEqual([[".a"], ["@container (max-width: 5px)", ".b"]]);
});

test("the stylesheet reader keeps the at-rules around each rule", () => {
  const found = rules(".a { width: clamp(1px, 2cqi, 3px); } @supports (width: 1cqi) { .c { --x: 3cqi; } }");
  expect(found.map(rule => rule.prelude)).toEqual([[".a"], ["@supports (width: 1cqi)", ".c"]]);
  expect(found.map(rule => rule.declarations.some(([, value]) => usesContainerUnit(value)))).toEqual([true, true]);
});
