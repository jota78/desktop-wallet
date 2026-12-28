import { expect, test } from "vitest";
import { parseRecipients } from "./recipientList";

test("a single optional header, UTF-8 BOM, quoted columns, blank lines and physical line numbers", () => {
  const result = parseRecipients('\uFEFF"Address","Amount"\r\n"sample-one","1.20"\n\n Orchard ; 0.01\rsample-two\t3', null, 2, 3);
  expect(result.errors).toEqual([]);
  expect(result.rows).toEqual([
    { recipient: "sample-one", amount: "1.20", line: 2 },
    { recipient: "Orchard", amount: "0.01", line: 4 },
    { recipient: "sample-two", amount: "3", line: 5 },
  ]);
});

test("shared amounts never replace amounts supplied on individual rows", () => {
  const result = parseRecipients("recipient\n sample-one\nsample-two\norchard,9", " 2.5 ", 2, 4);
  expect(result.rows.map(row => row.amount)).toEqual(["2.5", "2.5"]);
  expect(result.errors.map(row => row.line)).toEqual([4]);
  expect(parseRecipients("address\nsample-one", "0", 6, 10).errors[0].line).toBe(2);
});

test.each(["0", "0.00", "-1", "1e2", ".", "2.001", "5 0", "8.1.2", "+1", "1,00", "1;2", "9".repeat(61)])(
  "rejects malformed, nonpositive or out of range amounts such as %s", value => {
    const result = parseRecipients("address,amount\n\nsample-one," + value, null, 2, 2);
    expect(result.rows).toEqual([]);
    expect(result.errors.map(row => row.line)).toEqual([3]);
  },
);

test("rejects empty fields, extra columns, malformed quotes and repeated headers", () => {
  const result = parseRecipients('address,amount\n,2\nsample-one,\nsample-two\t3\t4\n"sample-three,3\naddress,amount', null, 2, 10);
  expect(result.errors.map(row => row.line)).toEqual([2, 3, 4, 5, 6]);
  expect(parseRecipients("sample-one,1.1", null, 0, 1).errors).toHaveLength(1);
  expect(parseRecipients("sample-one,0.000000000000000001", null, 18, 1).errors).toEqual([]);
});

test.each([16, 256])("respects a capacity of %i after subtracting manual rows", limit => {
  const list = Array.from({ length: limit }, (_, i) => "sample-" + i + ",1").join("\n");
  expect(parseRecipients(list, null, 2, limit).rows).toHaveLength(limit);
  expect(parseRecipients(list + "\nsample-extra,1", null, 2, limit).errors[0].line).toBe(limit + 1);
  expect(parseRecipients(list, null, 2, limit - 1).errors[0].line).toBe(limit);
});

test("a list above the room says how many recipients it has and how many fit", () => {
  const list = Array.from({ length: 1400 }, (_, index) => `sample-${index},1`).join("\n");
  const result = parseRecipients(`address,amount\n${list}\n\n`, null, 2, 256);
  expect(result.errors).toEqual([{ line: 258, message: "Too many recipients. The list has 1,400, and this transaction has room for 256. Split the list and send it in parts." }]);
});

test("an amount in the notation of a spreadsheet is named", () => {
  for (const amount of ["1E-06", "2.5e+3", "1e5"]) {
    expect(parseRecipients(`sample-one,${amount}`, null, 18, 2).errors).toEqual([{ line: 1, message: `Write ${amount} out as a decimal number, for example 0.000001.` }]);
  }
});
