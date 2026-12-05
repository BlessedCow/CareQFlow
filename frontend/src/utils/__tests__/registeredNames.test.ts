import { describe, expect, it } from "vitest";
import { findInsuranceNameVariants, findRegisteredName, suggestRegisteredName } from "../registeredNames";

describe("registered name matching", () => {
  it("matches registered names regardless of casing and repeated whitespace", () => {
    expect(findRegisteredName("  BLUE  SHIELD  ", ["Blue Shield"])).toBe("Blue Shield");
    expect(suggestRegisteredName(" BLUE SHIELD ", ["Blue Shield"])).toBeUndefined();
  });

  it("suggests a close name with adjacent letters transposed", () => {
    expect(suggestRegisteredName("Blue Sheild", ["Blue Shield", "Aetna"])).toBe("Blue Shield");
  });

  it("suggests names that differ in punctuation or word spacing", () => {
    expect(suggestRegisteredName("Optum Inc", ["Optum, Inc."])).toBe("Optum, Inc.");
    expect(suggestRegisteredName("United Health Care", ["UnitedHealthcare"])).toBe("UnitedHealthcare");
  });

  it("suggests insurance abbreviations only with matching carrier and region", () => {
    const full = "Example Blue Cross Blue Shield PA";
    const short = "Example BCBS of PA";
    expect(suggestRegisteredName(full, [short], "insurance")).toBe(short);
    expect(suggestRegisteredName(short, [full], "insurance")).toBe(full);
    expect(suggestRegisteredName(full, [short], "facility")).toBeUndefined();
    expect(suggestRegisteredName(full, ["Example Blue Cross Blue Shield CA"], "insurance")).toBeUndefined();
    expect(suggestRegisteredName(full, ["Example Blue Cross Blue Shield"], "insurance")).toBeUndefined();
    expect(suggestRegisteredName(full, ["Other BCBS of PA"], "insurance")).toBeUndefined();
    expect(findInsuranceNameVariants(full, [full, short, "Example BCBS of CA"])).toEqual([short]);
  });

  it("does not select an insurance variant when multiple registered options match", () => {
    expect(suggestRegisteredName("Example Blue Cross Blue Shield PA", [
      "Example BCBS PA", "Example BCBS of PA",
    ], "insurance")).toBeUndefined();
  });

  it("does not suggest a name when two distinct options are equally close", () => {
    expect(suggestRegisteredName("Test Plan C", ["Test Plan A", "Test Plan B"])).toBeUndefined();
  });

  it("does not suggest different numeric identifiers or unrelated names", () => {
    expect(suggestRegisteredName("Clinic 12", ["Clinic 13"])).toBeUndefined();
    expect(suggestRegisteredName("Aetna", ["Blue Shield"])).toBeUndefined();
    expect(suggestRegisteredName("ABC", ["ABD"])).toBeUndefined();
    expect(suggestRegisteredName("", ["Aetna"])).toBeUndefined();
  });
});
