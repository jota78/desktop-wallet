// @vitest-environment jsdom
// The topbar chip: the colours it resolves against the bar it sits on, in both themes, by the rule of
// designContrast.test.ts (4.5:1 for text), with the values of the app's own stylesheets.
import { expect, test } from "vitest";
import { render } from "@testing-library/react";
import tokens from "./design-system/tokens.json";
import { ConnectionRow } from "./ConnectionStatus";
import { connectionOrder, connectionStates, type ConnectionSnapshot } from "./connection";

const fsModule: string = "node:fs";
const fs = await import(/* @vite-ignore */ fsModule) as { readFileSync(path: string, encoding: "utf8"): string };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const css = (name: string) => fs.readFileSync(`${cwd}/src/${name}`, "utf8");
const themes = tokens.themes as Record<string, Record<string, string>>;

/** `name` as `rule {...}` of `sheet` sets it, or undefined. The last such rule wins. */
function value(sheet: string, theme: string, name: string): string | undefined {
  let found: string | undefined;
  for (const rule of css(sheet).matchAll(new RegExp(`(?:^|\\n)\\[data-theme${theme === "light" ? '="light"' : ""}\\]\\s*\\{([^}]*)\\}`, "g")))
    for (const hit of rule[1]!.matchAll(new RegExp(`${name}:\\s*(#[0-9a-f]{3,6})\\s*;`, "gi"))) found = hit[1]!;
  return found;
}
const full = (hex: string) => (hex.length === 4 ? `#${[...hex.slice(1)].map(x => x + x).join("")}` : hex).toLowerCase();
const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(full(hex).slice(at, at + 2), 16));
const lum = (c: number[]) => c.map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: number[], b: number[]) => { const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x); return (h! + 0.05) / (l! + 0.05); };
/** The chip's own tint: currentColor at 10% over the bar (connection-status.css). */
const tinted = (text: number[], ground: number[]) => text.map((v, i) => v * 0.1 + ground[i]! * 0.9);
const TONE: Record<string, string> = { positive: "success", progress: "accent-text", warning: "warning", neutral: "faint", danger: "danger" };

for (const theme of ["dark", "light"]) {
  test(`every state of the connection chip reads at 4.5:1 on the ${theme} topbar`, () => {
    // As App.tsx places it: .app-shell carries the theme, .topbar its --nav-top.
    const low: string[] = [];
    for (const state of connectionOrder) {
      const snapshot: ConnectionSnapshot = { state, blockHeight: 5, relay: "http://127.0.0.1:1/api", nethash: null, lastError: null };
      const view = render(<div className="app-shell" data-theme={theme}><header className="topbar"><ConnectionRow snapshot={snapshot} showBlock onOpen={() => {}} /></header></div>);
      const chip = view.container.querySelector<HTMLElement>(".connection-chip")!;
      const bar = view.container.querySelector<HTMLElement>(".topbar")!;
      const chipTheme = chip.closest<HTMLElement>("[data-theme]")!.dataset.theme!;
      const barTheme = bar.closest<HTMLElement>("[data-theme]")!.dataset.theme!;
      const token = TONE[connectionStates[state].tone]!;
      const text = rgb((chipTheme === "light" ? value("styles.css", "light", `--ir-color-${token}`) : undefined) ?? themes[chipTheme]![token]!);
      const ground = rgb(value("workspace.css", barTheme, "--nav-top")!);
      const ratio = contrast(text, tinted(text, ground));
      if (ratio < 4.5) low.push(`${connectionStates[state].label}: ${ratio.toFixed(2)}`);
      view.unmount();
    }
    expect(low).toEqual([]);
  });
}

test("the same tones in the light theme's own tokens read at 4.5:1 on the light topbar", () => {
  const ground = rgb(value("workspace.css", "light", "--nav-top")!);
  const ratios = Object.values(TONE).map(token => { const text = rgb(value("styles.css", "light", `--ir-color-${token}`) ?? themes.light![token]!); return contrast(text, tinted(text, ground)); });
  expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
});
