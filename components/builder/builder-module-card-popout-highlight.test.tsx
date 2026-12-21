// @vitest-environment jsdom
/**
 * SC-1127: the pop-out button is highlighted in a cell a third of the row wide
 * or narrower. Two joints are pinned: the card puts the class on the button
 * only when told the cell is narrow, and the width rule itself (33 counts,
 * 34 does not, custom Column Widths are honoured).
 */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BuilderModuleCard } from "@/components/builder/builder-module-card";
import { getSectionColumnPercent, isNarrowCellPercent } from "@/components/builder/builder-utils";
import type { BuilderTemplateModule, BuilderTemplateSection } from "@/lib/builder-template";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const emptyRect = () => new DOMRect(0, 0, 0, 0);
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= emptyRect;

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

const noop = () => {};

async function popoutButton(narrowCell?: boolean) {
  const module = { id: "m1", type: "text", column: "main", text: "<p>x</p>", settings: {} } as unknown as BuilderTemplateModule;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(
      <BuilderModuleCard
        module={module}
        sectionId="s1"
        isExpanded={false}
        narrowCell={narrowCell}
        onToggleExpanded={noop}
        onUpdateModule={noop}
        onUpdateModuleBackground={noop}
        onMoveUp={noop}
        onMoveDown={noop}
        onRemove={noop}
        onOpenGallery={noop}
        onOpenSocialIconGallery={noop}
        onUploadMedia={noop}
        onClone={noop}
      />
    );
  });
  const button = container.querySelector('button[aria-label="Open editor in popup"]');
  expect(button, "the pop-out button").not.toBeNull();
  return button as Element;
}

describe("BuilderModuleCard: pop-out button highlight", () => {
  it("is highlighted when the cell is narrow", async () => {
    expect((await popoutButton(true)).classList.contains("builder-module-popout-highlight")).toBe(true);
  });
  it("is plain when the cell is not narrow", async () => {
    expect((await popoutButton(false)).classList.contains("builder-module-popout-highlight")).toBe(false);
  });
  it("is plain when the prop is not passed", async () => {
    expect((await popoutButton()).classList.contains("builder-module-popout-highlight")).toBe(false);
  });
});

const section = (layout: string, columnWidths?: Record<string, string>) =>
  ({ id: "s", layout, modules: [], columnWidths }) as unknown as BuilderTemplateSection;
const narrow = (s: BuilderTemplateSection, column: string) => isNarrowCellPercent(getSectionColumnPercent(s, column));

describe("the narrow-cell width rule", () => {
  it("33 is narrow, 34 is not", () => {
    expect(isNarrowCellPercent(33)).toBe(true);
    expect(isNarrowCellPercent(34)).toBe(false);
  });
  it("3-, 4-, 5- and 6-column cells are narrow; 1- and 2-column cells are not", () => {
    expect(narrow(section("three-column"), "left")).toBe(true);
    expect(narrow(section("four-column"), "left")).toBe(true);
    expect(narrow(section("five-column"), "left")).toBe(true);
    expect(narrow(section("six-column"), "left")).toBe(true);
    expect(narrow(section("two-column"), "left")).toBe(false);
    expect(narrow(section("single"), "main")).toBe(false);
  });
  it("in a one-third / two-thirds layout only the narrow column is narrow", () => {
    expect(narrow(section("two-four"), "left")).toBe(true);
    expect(narrow(section("two-four"), "right")).toBe(false);
  });
  it("custom Column Widths decide per cell (25 / 75)", () => {
    const s = section("two-column", { left: "25", right: "75" });
    expect(narrow(s, "left")).toBe(true);
    expect(narrow(s, "right")).toBe(false);
  });
});
