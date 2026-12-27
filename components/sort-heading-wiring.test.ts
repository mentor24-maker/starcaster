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

  it("Personas: its script is started by app.js, so the heading's click handler gets bound", () => {
    const app = readFileSync(join(root, "public/app.js"), "utf8");
    expect(app).toMatch(/App\.manifests = \[[^\]]*App\.contactPersonas,/);
    const persona = readFileSync(join(jsDir, "contactPersonas.js"), "utf8");
    const init = persona.slice(persona.indexOf("function init()"), persona.indexOf("return {", persona.indexOf("function init()")));
    // The Create buttons carry their own onclick; init binding them too opens the page twice.
    expect(init).not.toContain("openCreatePage");
    // init() runs on every admin page: it must not load the list there too.
    expect(init).not.toContain("refresh(");
    expect(init).not.toContain("setTimeout");
  });

  it("Builder gallery and extensions tables: the whole heading cell sorts, the button only gives the keyboard a stop", () => {
    for (const file of ["components/builder/builder-gallery-modal.tsx", "components/builder/builder-extensions-page.tsx"]) {
      const src = readFileSync(join(root, file), "utf8");
      const btn = src.indexOf('className="table-sort-btn"');
      const buttonTag = src.slice(src.lastIndexOf("<button", btn), src.indexOf(">", btn));
      expect(buttonTag, file).not.toContain("onClick");
      const thTag = src.slice(src.lastIndexOf("<th", btn), src.lastIndexOf("<button", btn));
      expect(thTag, file).toContain("onClick");
    }
  });

  it("Acquire Score heading stays right-aligned over its numbers", () => {
    const css = readFileSync(join(root, "src/css/_tables.css"), "utf8");
    expect(css).toMatch(/th\.col-score:last-child\s*\{\s*text-align: right;/);
  });

  it("YouTube saved runs: Hashtags sorts whether tags arrive as a list or as plain text", () => {
    const yt = readFileSync(join(jsDir, "youtube.js"), "utf8");
    const line = yt.split("\n").find((l) => l.includes("key === 'hashtags'")) || "";
    expect(line).toContain("Array.isArray(row.tags)");
  });
});
