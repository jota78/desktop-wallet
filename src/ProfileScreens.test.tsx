// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProfileChooser } from "./ProfileScreens";
import type { ProfileSummary } from "./storage";

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function summary(overrides: Partial<ProfileSummary> = {}): ProfileSummary {
  return {
    id: "profile",
    name: "Savings",
    avatarId: "avatar-01",
    backgroundId: "roots",
    backgroundMotion: false,
    createdAt: "2026-01-01",
    networkLabel: "Devnet",
    requiresMigration: false,
    ...overrides,
  };
}

test("hidden profile tiles use distinct neutral labels for the profile, avatar and management controls", () => {
  const first = summary({ name: "Zelda Quinn", hideName: true, avatarId: null });
  const visible = summary({ id: "visible", name: "Savings", hideName: false });
  const second = summary({ id: "other", name: "River Xavier", hideName: true });
  const onSelect = vi.fn();
  const { container } = render(<ProfileChooser theme="light" profiles={[first, visible, second]} error={null}
    onSelect={onSelect} onCreate={vi.fn()} onRename={vi.fn()} onRemove={vi.fn()} />);
  for (const name of [first.name, second.name]) expect(container.innerHTML).not.toContain(name);
  expect(container.textContent).not.toMatch(/ZQ|RX/);
  expect(screen.queryByRole("img", { name: /initials/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Rename Hidden profile 1" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Remove Hidden profile 2" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Rename Savings" })).toBeTruthy();
  fireEvent.click(screen.getByText("Hidden profile 2"));
  expect(onSelect).toHaveBeenCalledWith(second);
  fireEvent.click(screen.getByRole("button", { name: "Rename Hidden profile 1" }));
  const field = screen.getByLabelText<HTMLInputElement>("Profile name");
  expect(field.value).toBe("");
  expect(container.innerHTML).not.toContain(first.name);
  fireEvent.change(field, { target: { value: "New name" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByText("Current name").nextElementSibling?.textContent).toBe("Hidden profile 1");
  expect(container.innerHTML).not.toContain(first.name);
});

test("a hidden label cannot replace the actual name in an explicit removal confirmation", async () => {
  const profile = summary({ hideName: true });
  const onRemove = vi.fn();
  const { container } = render(<ProfileChooser theme="dark" profiles={[profile]} error={null} onSelect={vi.fn()} onCreate={vi.fn()} onRename={vi.fn()} onRemove={onRemove} />);
  fireEvent.click(screen.getByRole("button", { name: "Remove Hidden profile" }));
  expect(screen.getByRole("heading", { name: "Remove Hidden profile?" })).toBeTruthy();
  expect(container.innerHTML).not.toContain(profile.name);
  fireEvent.click(screen.getByRole("button", { name: "Forgot password? Remove from device" }));
  const field = screen.getByLabelText("Type the profile name to confirm removal");
  expect(container.innerHTML).not.toContain(profile.name);
  fireEvent.click(screen.getByRole("button", { name: "Show name" }));
  expect(screen.getByLabelText("Type Savings to confirm removal")).toBe(field);
  fireEvent.click(screen.getByRole("button", { name: "Hide name" }));
  expect(container.innerHTML).not.toContain(profile.name);
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Remove profile" });
  fireEvent.change(field, { target: { value: "Hidden profile" } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(field, { target: { value: profile.name } });
  fireEvent.click(submit);
  await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith(profile.id, { forceConfirmName: profile.name }));
});

test("locked profile tiles show only non-sensitive metadata and require password or exact name fallback to remove", async () => {
  const onRemove = vi.fn(async () => {});
  render(<ProfileChooser theme="dark" profiles={[summary()]} error={null} onSelect={() => {}} onCreate={() => {}} onRename={async () => {}} onRemove={onRemove} />);
  expect(screen.getByText("Savings")).toBeTruthy();
  expect(screen.getByText("Devnet")).toBeTruthy();
  expect(screen.queryByText(/wallet/)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Remove Savings" }));
  expect(screen.getByRole("heading", { name: "Remove Savings?" })).toBeTruthy();
  expect(screen.getByText(/encrypted profile vault, its saved data, and any stored wallet keystores/)).toBeTruthy();
  expect(screen.getByText(/only be recoverable using their written recovery phrases/)).toBeTruthy();

  // Password removal path
  fireEvent.change(screen.getByLabelText("Profile password"), { target: { value: "profile-pass-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove profile" }));
  await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("profile", { password: "profile-pass-123" }));
});

test("removing a locked profile supports Forgot password exact-name confirmation fallback", async () => {
  const onRemove = vi.fn(async () => {});
  render(<ProfileChooser theme="dark" profiles={[summary()]} error={null} onSelect={() => {}} onCreate={() => {}} onRename={async () => {}} onRemove={onRemove} />);
  fireEvent.click(screen.getByRole("button", { name: "Remove Savings" }));
  fireEvent.click(screen.getByRole("button", { name: "Forgot password? Remove from device" }));
  const confirm = screen.getByLabelText("Type Savings to confirm removal");
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Remove profile" });
  expect(submit.disabled).toBe(true);
  fireEvent.change(confirm, { target: { value: "Savings" } });
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("profile", { forceConfirmName: "Savings" }));
});

test.each([
  ["two spaces", "My  savings", "My savings"],
  ["a no-break space", "My\u00a0savings", "My savings"],
  ["an accent in two parts", "Cafe\u0301", "Caf\u00e9"],
  ["a character that draws nothing", "Sav\u200bings", "Savings"],
])("a profile name with %s is confirmed by typing it as it looks", async (_what, name, typed) => {
  const onRemove = vi.fn(async () => {});
  render(<ProfileChooser theme="dark" profiles={[summary({ name })]} error={null} onSelect={() => {}} onCreate={() => {}} onRename={async () => {}} onRemove={onRemove} />);
  fireEvent.click(screen.getByRole("button", { name: /^Remove / }));
  fireEvent.click(screen.getByRole("button", { name: "Forgot password? Remove from device" }));
  const confirm = screen.getByLabelText(/to confirm removal$/);
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Remove profile" });
  for (const other of ["", "My", "Mysavings", "my savings", `${typed}x`]) {
    fireEvent.change(confirm, { target: { value: other } });
    expect(submit.disabled, other).toBe(true);
  }
  fireEvent.change(confirm, { target: { value: typed } });
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("profile", { forceConfirmName: name }));
});

test("a profile name that draws nothing at all is confirmed only by pasting it", async () => {
  const onRemove = vi.fn(async () => {});
  render(<ProfileChooser theme="dark" profiles={[summary({ name: "\u200b" })]} error={null} onSelect={() => {}} onCreate={() => {}} onRename={async () => {}} onRemove={onRemove} />);
  fireEvent.click(screen.getByRole("button", { name: /^Remove / }));
  fireEvent.click(screen.getByRole("button", { name: "Forgot password? Remove from device" }));
  const confirm = screen.getByLabelText(/to confirm removal$/);
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Remove profile" });
  for (const other of ["", " ", "\u00ad", "x"]) {
    fireEvent.change(confirm, { target: { value: other } });
    expect(submit.disabled, JSON.stringify(other)).toBe(true);
  }
  fireEvent.change(confirm, { target: { value: "\u200b" } });
  fireEvent.click(submit);
  await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("profile", { forceConfirmName: "\u200b" }));
});

test("a legacy profile shows an Upgrade needed badge and removes via exact profile name", async () => {
  const onRemove = vi.fn(async () => {});
  render(<ProfileChooser theme="dark" profiles={[summary({ requiresMigration: true })]} error={null} onSelect={() => {}} onCreate={() => {}} onRename={async () => {}} onRemove={onRemove} />);
  expect(screen.getByText("Upgrade needed")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Rename Savings" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove Savings" }));
  expect(screen.queryByLabelText("Profile password")).toBeNull();
  fireEvent.change(screen.getByLabelText("Type Savings to confirm removal"), { target: { value: "Savings" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove profile" }));
  await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("profile", { forceConfirmName: "Savings" }));
});

test("the first-run fine print describes profile vault encryption and key lifecycle", () => {
  render(<ProfileChooser theme="dark" profiles={[]} error={null} onSelect={() => {}} onCreate={() => {}} onRename={async () => {}} onRemove={async () => {}} />);
  expect(screen.queryByText(/in memory for this session only/)).toBeNull();
  expect(screen.getByText(/Your profile metadata and wallet recovery phrases stay on this device, encrypted under your profile password\./)).toBeTruthy();
  expect(screen.getByText(/Keys open in memory when needed and are released when the profile locks\./)).toBeTruthy();
});
