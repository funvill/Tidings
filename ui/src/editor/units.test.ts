import { describe, expect, it } from "vitest";
import { longDate } from "../text/editor";
import { inchesText, pointsFromInches } from "./units";

describe("lengths in inches", () => {
  it("shows points as inches to two decimals", () => {
    expect(inchesText(36)).toBe("0.50");
    expect(inchesText(72)).toBe("1.00");
    expect(inchesText(0)).toBe("0.00");
    expect(inchesText(846 + 36)).toBe("12.25");
  });

  it("reads inches typed in as points, and refuses what is not a number", () => {
    expect(pointsFromInches("0.5")).toBe(36);
    expect(pointsFromInches(" 1.25 in ")).toBe(90);
    expect(pointsFromInches("-1")).toBe(-72);
    expect(pointsFromInches("")).toBeNull();
    expect(pointsFromInches("abc")).toBeNull();
  });

  it("takes a decimal comma or point, and refuses exponents, hex and other number forms", () => {
    expect(pointsFromInches("1,5")).toBe(108);
    expect(pointsFromInches(",5")).toBe(36);
    expect(pointsFromInches("2.")).toBe(144);
    for (const bad of ["1e3", "0x10", "1_0", "Infinity", "1.2.3", "1,2,3", "+-1", ".", "1 2"]) expect(pointsFromInches(bad)).toBeNull();
  });
});

describe("longDate", () => {
  it("writes the date a photo was taken without the machine's locale", () => {
    expect(longDate("2026-04-14T09:30:00")).toBe("14 April 2026");
    expect(longDate("2026-12-01")).toBe("1 December 2026");
  });

  it("gives nothing for no date or one it can't read", () => {
    expect(longDate(null)).toBeNull();
    expect(longDate("someday")).toBeNull();
    expect(longDate("2026-13-01T00:00:00")).toBeNull();
  });
});
