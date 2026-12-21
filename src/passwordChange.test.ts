// @vitest-environment jsdom
// A password change wipes every open wallet key on the native side. The page has to forget its handles with them.
import { beforeEach, expect, test, vi } from "vitest";

const native = vi.hoisted(() => ({ keys: new Set<number>(), next: 1 }));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    if (cmd === "vault_unlock_wallet") {
      const key = native.next++;
      native.keys.add(key);
      return { key, address: args["address"], publicKey: "ab" };
    }
    if (cmd === "profile_change_password") { native.keys.clear(); return undefined; }
    if (cmd === "profile_lock" || cmd === "plugin:iceroot|wallet_lock") { native.keys.clear(); return 1; }
    if (cmd === "plugin:iceroot|id_key_release") { native.keys.delete(args["key"] as number); return undefined; }
    throw new Error(`unexpected command ${cmd}`);
  },
}));

import { anyOpen } from "./keys";
import { lockSettled, openVaultKey, pqKeyFor } from "./pqKeys";
import { changeProfilePassword, lockProfileVault } from "./profileVault";

const place = { index: 0, address: "throwaway-address" };

beforeEach(async () => { await lockProfileVault(); await lockSettled(); });

test("after a profile lock the page holds no handle, so the next signing opens the key again", async () => {
  const key = await openVaultKey("w1", "p1", place);
  expect(native.keys.has(key.handle)).toBe(true);
  await lockProfileVault();
  expect(native.keys.size).toBe(0);
  expect(pqKeyFor("w1")).toBeUndefined();
  expect(anyOpen()).toBe(false);
});

test("after a password change the page holds no handle either, and the wallet opens again", async () => {
  await openVaultKey("w1", "p1", place);
  await changeProfilePassword("p1", "old-password-123", "new-password-456");
  expect(pqKeyFor("w1")).toBeUndefined();
  expect(anyOpen()).toBe(false);
  await lockSettled();
  const again = await openVaultKey("w1", "p1", place);
  expect(native.keys.has(again.handle)).toBe(true);
});

test("a refused password change leaves the open wallet as it is", async () => {
  const key = await openVaultKey("w1", "p1", place);
  await expect(changeProfilePassword("p1", "old-password-123", "short")).rejects.toThrow();
  expect(pqKeyFor("w1")).toEqual(key);
});
