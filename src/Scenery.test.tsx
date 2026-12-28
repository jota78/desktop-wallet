// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AvatarPicker, avatarOptions } from "./Avatar";
import { BackgroundPicker, WalletBackdrop, backgroundOptions } from "./Background";
import { AppearanceFlow } from "./AppearanceFlow";
import { PqError } from "./pqKeys";
import { resolveBackground } from "./scenery";
import vaultFixture from "./test/fixtures/upgrade-0.1.10/vault-payload.json";
import { parseUserProfile, validAvatarId, validBackgroundId } from "./storage";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("all avatars and every new backdrop can be selected with distinct, valid identifiers", () => {
  const onChange = vi.fn();
  render(<AvatarPicker value="avatar-01" onChange={onChange} />);
  expect(screen.getAllByRole("radio")).toHaveLength(24);
  expect(avatarOptions.every(avatar => validAvatarId(avatar.id))).toBe(true);
  cleanup();
  render(<BackgroundPicker value="plain" onChange={onChange} />);
  const ids = backgroundOptions.map(option => option.id);
  expect(new Set(ids).size).toBe(9);
  expect(ids.every(validBackgroundId)).toBe(true);
  for (const option of backgroundOptions.filter(item => item.id !== "plain")) {
    fireEvent.click(screen.getByRole("radio", { name: option.label }));
    expect(onChange).toHaveBeenLastCalledWith(option.id);
  }
});

test("retired backgrounds open with a corresponding landscape without modifying saved choices", () => {
  const onChange = vi.fn();
  const { container } = render(<><BackgroundPicker value="glacier" onChange={onChange} /><WalletBackdrop backgroundId="glacier" /></>);
  expect(screen.queryByRole("radio", { name: "Glacier" })).toBeNull();
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Fjord" }).checked).toBe(true);
  expect(container.querySelector(".wallet-backdrop-fjord .scenic-panorama")).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
  const scenes = {
    roots: "alpine", glacier: "fjord", contours: "cedar", stars: "borealis", crystal: "fjord", plain: "plain",
    aurora: "borealis", icefall: "alpine", frost: "alpine", tides: "tide", orbit: "borealis", halo: "daybreak",
  };
  for (const [id, scene] of Object.entries(scenes)) {
    expect(validBackgroundId(id)).toBe(true);
    expect(parseUserProfile({ ...vaultFixture.profile, backgroundId: id }).backgroundId).toBe(id);
    expect(resolveBackground(id).id).toBe(scene);
  }
  expect(validBackgroundId("../../wallpaper")).toBe(false);
});

test("landscape motion obeys the operating system and changing back to Plain removes the scenery", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const { container, rerender } = render(<WalletBackdrop backgroundId="daybreak" motion />);
  expect(container.querySelector(".wallet-backdrop-daybreak .scenic-panorama")).toBeTruthy();
  expect(container.querySelector(".wallet-backdrop")?.getAttribute("data-motion")).toBe("false");
  rerender(<WalletBackdrop backgroundId="plain" motion />);
  expect(container.querySelector(".scenic-panorama")).toBeNull();
  expect(container.querySelector(".wallet-backdrop-plain")).toBeTruthy();
});

test("a stored Roots background displays Alpine without changing the setting", () => {
  const { container } = render(<WalletBackdrop backgroundId="roots" />);
  expect(container.querySelector(".wallet-backdrop-alpine")).toBeTruthy();
});

test.each([
  { change: "none", expected: undefined },
  { change: "avatar", expected: [null, "roots", true] },
  { change: "scene", expected: ["avatar-07", "fjord", true] },
  { change: "return", expected: undefined },
])("appearance preserves Roots unless a different scene is chosen ($change)", async ({ change, expected }) => {
  const onSave = vi.fn(async () => {});
  render(<AppearanceFlow name="North Shore Savings" avatarId="avatar-07" backgroundId="roots" backgroundMotion
    onSave={onSave} onPreview={vi.fn()} onExit={vi.fn()} />);
  if (change === "avatar") fireEvent.click(screen.getByRole("button", { name: "Use initials" }));
  fireEvent.click(screen.getByRole("button", { name: "Choose background" }));
  if (change === "scene" || change === "return") fireEvent.click(screen.getByRole("radio", { name: "Fjord" }));
  if (change === "return") fireEvent.click(screen.getByRole("radio", { name: "Alpine" }));
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await screen.findByText("Made yours.");
  expect(onSave.mock.calls).toEqual(expected ? [expected] : []);
});

test("a refused save of the appearance says why", async () => {
  const why = "The wallet data changed in another window. Lock and open this profile again.";
  render(<AppearanceFlow name="North Shore Savings" avatarId="avatar-07" backgroundId="roots" backgroundMotion
    onSave={vi.fn(async () => { throw new PqError("VaultChanged", why); })} onPreview={vi.fn()} onExit={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Use initials" }));
  fireEvent.click(screen.getByRole("button", { name: "Choose background" }));
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  expect((await screen.findByRole("alert")).textContent).toBe(why);
});
