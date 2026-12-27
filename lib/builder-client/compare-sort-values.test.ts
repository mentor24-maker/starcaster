import { describe, expect, it } from "vitest";
import { compareSortValues } from "./compare-sort-values";

describe("compareSortValues", () => {
  const sortWith = (values: Array<string | number | null | undefined>, dir: "asc" | "desc") =>
    [...values].sort((a, b) => compareSortValues(a, b, dir));

  it("puts blanks last whichever way it sorts", () => {
    const values = ["b", "", "a", null, "c", undefined, "  "];
    expect(sortWith(values, "asc").slice(0, 3)).toEqual(["a", "b", "c"]);
    expect(sortWith(values, "desc").slice(0, 3)).toEqual(["c", "b", "a"]);
  });

  it("compares numbers as numbers", () => {
    expect(sortWith([4284, 989, 1200], "asc")).toEqual([989, 1200, 4284]);
    expect(sortWith([4284, NaN, 989], "desc")[2]).toBeNaN();
  });

  it("compares numbers written as text as numbers, decimals and negatives included", () => {
    expect(sortWith(["10", "7.5", "7.25"], "asc")).toEqual(["7.25", "7.5", "10"]);
    expect(sortWith(["3", "-5", "-2"], "asc")).toEqual(["-5", "-2", "3"]);
  });
});
