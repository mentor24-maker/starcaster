import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every sort heading in the admin pages must be named by a script (SC-1179).
 * Twice a heading was given one id while the script looked for another, so the
 * heading did nothing and no test noticed. This reads the markup and the
 * scripts and fails on any `<th id="...Sort...">` nothing refers to.
 */
const root = process.cwd();
const pagesDir = join(root, "src/pages");
const jsDir = join(root, "public/js");

function readAll(dir: string, ext: string): string {
  return readdirSync(dir)
    .filter((f) => f.endsWith(ext))
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
}

const pages = readAll(pagesDir, ".html");
const scripts = readAll(jsDir, ".js");

const headingIds = [...pages.matchAll(/<th[^>]*\bid="([A-Za-z0-9_]*Sort[A-Za-z0-9_]*)"/g)].map((m) => m[1]);

describe("sort headings are wired to a script", () => {
  it("finds the headings it is meant to check", () => {
    expect(headingIds.length).toBeGreaterThan(40);
  });

  it.each(headingIds)("%s is referenced by a script", (id) => {
    expect(scripts.includes(`'${id}'`) || scripts.includes(`"${id}"`)).toBe(true);
  });

  it("every Assets heading that sorts gets a button from updateAssetSortButtons", () => {
    const assets = readFileSync(join(jsDir, "assets.js"), "utf8");
    const block = assets.slice(assets.indexOf("function updateAssetSortButtons"), assets.indexOf("function getAssetSortValue"));
    for (const id of headingIds.filter((h) => h.startsWith("assetsSort"))) {
      expect(block, id).toContain(`'${id}'`);
    }
  });
});
