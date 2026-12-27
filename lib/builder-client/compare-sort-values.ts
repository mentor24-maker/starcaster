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

export function compareSortValues(a: SortCellValue, b: SortCellValue, dir: "asc" | "desc"): number {
  const aBlank = isBlank(a);
  const bBlank = isBlank(b);
  if (aBlank || bBlank) return aBlank && bBlank ? 0 : aBlank ? 1 : -1;
  const result =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
  return dir === "desc" ? -result : result;
}
