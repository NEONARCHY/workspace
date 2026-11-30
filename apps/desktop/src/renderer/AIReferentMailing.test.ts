import { describe, expect, it } from "vitest";
import { parseMailingAddresses } from "./AIReferentMailing";

describe("recipient list parsing", () => {
  it.each([
    ["one@example.org", ["one@example.org"]],
    ["one@example.org, ONE@example.org", ["ONE@example.org"]],
    ["one@example.org;two@exat.uz\nthree@example.org", ["one@example.org", "two@exat.uz", "three@example.org"]],
  ])("keeps unique addresses from %s", (input, addresses) => {
    expect(parseMailingAddresses(input)).toEqual({ addresses, invalid: undefined });
  });

  it("reports an invalid item even when other addresses are valid", () => {
    expect(parseMailingAddresses("one@example.org; broken; two@example.org").invalid).toBe("broken");
  });
});
