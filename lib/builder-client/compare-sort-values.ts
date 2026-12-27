/**
 * Compares two cell values for a sort, blanks last in BOTH directions
 * (Alphire UX 8.7). The React twin of `App.compareSortValues` in
 * `public/js/core.js`: a column sorted either way never opens on a screenful
 * of empty rows. Numbers compare as numbers, everything else as text.
 */
export type SortCellValue = string | number | null | undefined;

function isBlank(value: SortCellValue): boolean {
  return (
    value == null ||
    (typeof value === "string" && value.trim() === "") ||
    (typeof value === "number" && Number.isNaN(value))
  );
}

// A number, or a number written as text ("7.25", "-2"): compared as numbers.
function isPlainNumber(value: SortCellValue): boolean {
  return typeof value === "number" || (typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value));
}

export function compareSortValues(a: SortCellValue, b: SortCellValue, dir: "asc" | "desc"): number {
  const aBlank = isBlank(a);
  const bBlank = isBlank(b);
  if (aBlank || bBlank) return aBlank && bBlank ? 0 : aBlank ? 1 : -1;
  const result =
    isPlainNumber(a) && isPlainNumber(b)
      ? Number(a) - Number(b)
      : String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
  return dir === "desc" ? -result : result;
}
