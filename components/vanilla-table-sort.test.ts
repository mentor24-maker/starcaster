// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sortable headings on the frozen vanilla admin screens (SC-1179, Alphire UX
 * 8.7). public/js/core.js is a plain browser script, so its two sort helpers
 * are cut out of the file and run here against a real DOM: the test exercises
 * the code that ships, not a copy.
 */
function loadHelpers() {
  const source = readFileSync(join(process.cwd(), "public/js/core.js"), "utf8");
  const start = source.indexOf("App.setSortHeader = function");
  expect(start).toBeGreaterThan(-1);
  const App: Record<string, any> = {};
  new Function("App", "document", source.slice(start))(App, document);
  return App;
}

const App = loadHelpers();

function head(label = "Name") {
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th id=\"h\" tabindex=\"0\">" + label + "</th></tr></thead>";
  document.body.appendChild(table);
  return table.querySelector("th") as HTMLTableCellElement;
}

describe("App.setSortHeader", () => {
  it("puts a real button in the cell and says nothing is sorted yet", () => {
    const th = head();
    const btn = App.setSortHeader(th, "Name", null) as HTMLButtonElement;
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.type).toBe("button");
    expect(th.getAttribute("aria-sort")).toBe("none");
    expect(th.hasAttribute("tabindex")).toBe(false);
    expect(btn.textContent).toBe("Name");
  });

  it("follows the direction both ways and reuses the same button on every render", () => {
    const th = head();
    const first = App.setSortHeader(th, "Name", "asc") as HTMLButtonElement;
    expect(th.getAttribute("aria-sort")).toBe("ascending");
    expect(first.textContent).toBe("Name ▲");
    const second = App.setSortHeader(th, "Name", "desc") as HTMLButtonElement;
    expect(second).toBe(first);
    expect(th.getAttribute("aria-sort")).toBe("descending");
    expect(second.textContent).toBe("Name ▼");
    expect(th.querySelectorAll("button").length).toBe(1);
  });

  it("a click on the button reaches a handler already bound to the cell", () => {
    const th = head();
    let clicks = 0;
    th.addEventListener("click", () => { clicks += 1; });
    const btn = App.setSortHeader(th, "Name", null) as HTMLButtonElement;
    btn.click();
    expect(clicks).toBe(1);
  });

  it("finds the cell when handed the button inside it", () => {
    const th = head();
    const btn = App.setSortHeader(th, "Name", null) as HTMLButtonElement;
    App.setSortHeader(btn, "Name", "desc");
    expect(th.getAttribute("aria-sort")).toBe("descending");
    expect(th.querySelectorAll("button").length).toBe(1);
  });
});

describe("App.compareSortValues", () => {
  const sort = (values: any[], dir: "asc" | "desc") => [...values].sort((a, b) => App.compareSortValues(a, b, dir));

  it("keeps blanks last whichever way the column is sorted", () => {
    const values = ["beta", "", "Alpha", null, "gamma", undefined, "   "];
    expect(sort(values, "asc").slice(0, 3)).toEqual(["Alpha", "beta", "gamma"]);
    expect(sort(values, "desc").slice(0, 3)).toEqual(["gamma", "beta", "Alpha"]);
    for (const dir of ["asc", "desc"] as const) {
      const out = sort(values, dir);
      expect(out.slice(3).every((v) => v == null || String(v).trim() === "")).toBe(true);
    }
  });

  it("sorts numbers as numbers and a 40-character name without trouble", () => {
    expect(sort([10, 2, NaN, 33], "asc")).toEqual([2, 10, 33, NaN]);
    expect(sort([10, 2, NaN, 33], "desc").slice(0, 3)).toEqual([33, 10, 2]);
    const long = "N".repeat(40);
    expect(sort([long, "a"], "asc")).toEqual(["a", long]);
  });
});
