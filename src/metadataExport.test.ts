// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";

const tauri = vi.hoisted(() => ({ native: true, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: () => tauri.native }));

import { saveMetadataExport } from "./metadataExport";

afterEach(() => { tauri.native = true; tauri.invoke.mockReset(); vi.restoreAllMocks(); });

test("the desktop app saves the export with its native command and starts no download", async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  tauri.invoke.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await saveMetadataExport("{}")).toBe(true);
  expect(await saveMetadataExport("{}")).toBe(false);
  expect(tauri.invoke.mock.calls).toEqual([["save_metadata_export", { text: "{}" }], ["save_metadata_export", { text: "{}" }]]);
  expect(click).not.toHaveBeenCalled();
});

test("a write that failed is an error with its reason, never a saved file", async () => {
  tauri.invoke.mockRejectedValueOnce("The file was not saved: Permission denied (os error 13)");
  await expect(saveMetadataExport("{}")).rejects.toThrow("The file was not saved: Permission denied (os error 13)");
});
