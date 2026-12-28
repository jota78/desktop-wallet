import { expect, test } from "vitest";
import { addressTaken } from "./addressTaken";

const own = { address: "tice1own", kind: "phrase", name: "Alder" } as const;
const tracked = { address: "tice1tracked", kind: "watch", name: "Savings" } as const;

test("a tracked address says what to delete before its phrase can be imported", () => {
  expect(addressTaken([own, tracked], "tice1new")).toBeNull();
  expect(addressTaken([], "tice1own")).toBeNull();
  expect(addressTaken([own, tracked], "tice1own")).toBe("This address is already a wallet of this profile.");
  expect(addressTaken([own, tracked], "tice1tracked"))
    .toBe("This profile already tracks this address as Savings. Delete that tracked wallet, then import the recovery phrase again.");
  // A real wallet with the address decides, also beside a tracked entry of old data.
  expect(addressTaken([{ ...tracked, address: own.address }, own], "tice1own")).toBe("This address is already a wallet of this profile.");
});
