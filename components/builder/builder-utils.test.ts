import { describe, expect, it } from "vitest";
import {
  promoteThemeStylesPageBackground,
  finalizeThemeStylesPageBackground,
  type BuilderTemplateSection,
} from "@/lib/builder-template";
import {
  applyButtonBackgroundSettings,
  buildClonedPageCreatePayload,
  columnHasOnlyOverlayImageModules,
  getButtonBackgroundSettings,
  getCellContentAlignmentStyle,
  getHeadingModuleStyle,
  getImageOverlayStyle,
  getImageModuleShellStyle,
  getImageModuleStyle,
  getImageMaxWidthPx,
  getModuleWidthShellStyle,
  getModuleWidthStyle,
  getPlainTextModuleStyle,
  getTextModuleFrameStyle,
  getTextModuleRhythmStyle,
  getTextModuleWidthStyle,
  getTableWrapStyle,
  getSectionHorizontalMarginStyle,
  getSectionWidthStyle,
  getOverlayFlowCollapsedModuleStyle,
  getOverlayFlowCollapsedSectionStyle,
  getSpeechBubbleBodyStyle,
  getSpeechBubbleModuleStyle,
  buildBuilderThemeStyles,
  getBuilderThemeStyleVars,
  getThemePaletteRoleVars,
  getSectionButtonRoleVars,
  getSectionSurfaceTone,
  getThemeButtonVars,
  getButtonModuleStyle,
  getBuilderThemePageMarginStyle,
  getThemeRootVars,
  isFloatingImageModule,
  isOverlayImageModule,
  sectionHasOnlyOverlayImageModules,
  resolveShellPageBackground,
  resolveThemePageBackground,
  readThemeStylesPageBackground,
  coerceThemeShellBackgroundSource,
  getThemeShellBackgroundSeedColor,
  seedThemeStylesPageBackground,
  sectionHasOnlyPageOverlayImageModules,
  sectionHasOnlySectionScopedOverlayModules,
  isSectionScopedOverlayDecor,
  resolveSectionScopedOverlaySectionZIndex
} from "@/components/builder/builder-utils";
import { createDefaultTheme, createEmptySection, normalizeLayoutSections, normalizeTheme, normalizeThemeTreatments } from "@/lib/builder-template";

describe("overlay flow collapse helpers", () => {
  it("detects floating image modules", () => {
    expect(
      isFloatingImageModule({
        type: "floating-image",
        settings: {}
      } as never)
    ).toBe(true);
    expect(
      isOverlayImageModule({
        type: "floating-image",
        settings: {}
      } as never)
    ).toBe(true);
    expect(
      isOverlayImageModule({
        type: "image",
        settings: { positionMode: "overlay", variant: "image" }
      } as never)
    ).toBe(true);
    expect(
      isOverlayImageModule({
        type: "image",
        settings: { positionMode: "inline", variant: "image" }
      } as never)
    ).toBe(false);
  });

  it("resolves section z-index from module settings (floor 40)", () => {
    const section = {
      modules: [{ type: "floating-image", settings: { trigger: "button", zIndex: "120" } }]
    } as never;

    expect(resolveSectionScopedOverlaySectionZIndex(section)).toBe(120);
  });

  it("treats button-trigger floating images as section-scoped decor", () => {
    const decor = {
      type: "floating-image",
      settings: { effect: "bounce" }
    } as never;

    expect(isSectionScopedOverlayDecor(decor)).toBe(true);
    expect(sectionHasOnlySectionScopedOverlayModules({ modules: [decor] } as never)).toBe(true);
    expect(sectionHasOnlyPageOverlayImageModules({ modules: [decor] } as never)).toBe(false);
  });

  it("collapses section layout box for game-trigger full-page overlay sections", () => {
    const section = {
      modules: [{ type: "floating-image", settings: { trigger: "game" } }]
    } as never;

    expect(sectionHasOnlyOverlayImageModules(section)).toBe(true);
    expect(getOverlayFlowCollapsedSectionStyle(true)).toEqual({
      marginTop: 0,
      marginBottom: 0,
      paddingTop: 0,
      paddingBottom: 0,
      minHeight: 0,
      overflow: "visible"
    });
    expect(getOverlayFlowCollapsedModuleStyle(true)).toMatchObject({
      position: "absolute",
      inset: 0,
      width: "100%"
    });
  });

  it("does not collapse sections that mix overlay and inline modules", () => {
    const section = {
      modules: [
        { type: "image", settings: { positionMode: "overlay" } },
        { type: "text", settings: {} }
      ]
    } as never;

    expect(sectionHasOnlyOverlayImageModules(section)).toBe(false);
    expect(
      columnHasOnlyOverlayImageModules([
        { type: "image", settings: { positionMode: "overlay" } } as never
      ])
    ).toBe(true);
  });
});

describe("getImageModuleShellStyle", () => {
  it("nudges inline images using signed horizontal and vertical offsets", () => {
    const style = getImageModuleShellStyle({
      positionMode: "inline",
      horizontalOffset: "12",
      verticalOffset: "8"
    });

    expect(style.transform).toBe("translate(12px, -8px)");
    expect(style.position).toBe("relative");
  });

  it("appends nudge transforms after overlay anchor transforms", () => {
    const style = getImageModuleShellStyle({
      positionMode: "overlay",
      overlayAnchor: "center",
      offsetX: "0",
      offsetY: "0",
      horizontalOffset: "-6",
      verticalOffset: "10"
    });

    expect(style.transform).toContain("translate(-50%, -50%)");
    expect(style.transform).toContain("translate(0px, 0px)");
    expect(style.transform).toContain("translate(-6px, -10px)");
  });
});

describe("getTextModuleWidthStyle", () => {
  it("returns undefined at full width so text keeps normal block flow", () => {
    expect(getTextModuleWidthStyle({})).toBeUndefined();
    expect(getTextModuleWidthStyle({ size: "100" })).toBeUndefined();
  });

  it("narrows the box and centers it when narrowed with center alignment", () => {
    const style = getTextModuleWidthStyle({ size: "50", alignment: "center" });

    expect(style?.width).toBe("50%");
    expect(style?.maxWidth).toBe("100%");
    expect(style?.marginLeft).toBe("auto");
    expect(style?.marginRight).toBe("auto");
  });

  it("pushes a narrowed box left for left alignment and right for right alignment", () => {
    const left = getTextModuleWidthStyle({ size: "66", alignment: "left" });
    expect(left?.marginLeft).toBeUndefined();
    expect(left?.marginRight).toBe("auto");

    const right = getTextModuleWidthStyle({ size: "66", alignment: "right" });
    expect(right?.marginLeft).toBe("auto");
    expect(right?.marginRight).toBeUndefined();
  });
});

describe("getTextModuleFrameStyle", () => {
  it("returns an empty style for an untouched module, so existing pages do not move", () => {
    expect(getTextModuleFrameStyle({})).toEqual({});
  });

  it("draws the border only once it has width, defaulting to solid", () => {
    expect(getTextModuleFrameStyle({ borderColor: "#123456" }).border).toBeUndefined();
    expect(getTextModuleFrameStyle({ borderWidth: "3", borderColor: "#123456" }).border).toBe(
      "3px solid #123456"
    );
    expect(getTextModuleFrameStyle({ borderWidth: "2", borderStyle: "dashed" }).border).toBe(
      "2px dashed #214c71"
    );
  });

  it('draws nothing for style "none" even with a width set', () => {
    expect(getTextModuleFrameStyle({ borderWidth: "3", borderStyle: "none" }).border).toBeUndefined();
  });

  it("carries the module's own fill, so it is bounded by the frame", () => {
    /*
     * Operator, 2026-08-15: "I want the background color constrained by the
     * boundary." The fill used to be painted by the module wrapper — a
     * full-column box with square corners, outside the padding — so a
     * narrow, rounded, padded text block showed its colour as a rectangle
     * behind the frame rather than inside it. Here it is one box with the
     * border and the radius.
     */
    const style = getTextModuleFrameStyle({
      backgroundMode: "color",
      backgroundColor: "#c8f169",
      borderRadius: "20",
      borderWidth: "2"
    });
    expect(style.background).toContain("#c8f169");
    expect(style.borderRadius).toBe("20px");

    // Still nothing on a module that has never been given one (mode "none"),
    // which is what keeps every existing text block exactly where it is.
    expect(getTextModuleFrameStyle({}).background).toBeUndefined();
  });

  it("keeps the Width setting honest once a border or padding exists", () => {
    expect(getTextModuleFrameStyle({ borderWidth: "2" }).boxSizing).toBe("border-box");
    expect(getTextModuleFrameStyle({ paddingLeft: "20" }).boxSizing).toBe("border-box");
    expect(getTextModuleFrameStyle({}).boxSizing).toBeUndefined();
  });

  it("applies the four padding sides only when one is set", () => {
    expect(getTextModuleFrameStyle({}).paddingTop).toBeUndefined();

    const style = getTextModuleFrameStyle({ paddingTop: "15", paddingLeft: "20" });
    expect(style.paddingTop).toBe("15px");
    expect(style.paddingBottom).toBe("0px");
    expect(style.paddingLeft).toBe("20px");
    expect(style.paddingRight).toBe("0px");
  });

  it("rounds corners and carries the offset nudge", () => {
    const style = getTextModuleFrameStyle({
      borderRadius: "10",
      horizontalOffset: "4",
      verticalOffset: "-4"
    });
    expect(style.borderRadius).toBe("10px");
    expect(style.transform).toBe("translate(4px, 4px)");
  });
});

describe("getTextModuleRhythmStyle", () => {
  it("is undefined until the operator sets something, so themed text is untouched", () => {
    expect(getTextModuleRhythmStyle({})).toBeUndefined();
    expect(getTextModuleRhythmStyle({ lineHeight: "", paragraphGap: "" })).toBeUndefined();
  });

  it("emits line height on its own", () => {
    const style = getTextModuleRhythmStyle({ lineHeight: "1.2" }) ?? {};
    expect(style.lineHeight).toBe("1.2");
    expect(style).not.toHaveProperty("--bx-para-gap");
  });

  it("emits the paragraph gap as the custom property the stylesheet reads", () => {
    const style = (getTextModuleRhythmStyle({ paragraphGap: "4" }) ?? {}) as Record<string, string>;
    expect(style["--bx-para-gap"]).toBe("4px");
    expect(style.lineHeight).toBeUndefined();
  });

  // Paragraphs sitting flush is a real look, so 0 must survive the
  // truthiness check that drops an unset value.
  it("keeps a zero gap", () => {
    const style = (getTextModuleRhythmStyle({ paragraphGap: "0" }) ?? {}) as Record<string, string>;
    expect(style["--bx-para-gap"]).toBe("0px");
  });

  it("ignores values that are not numbers", () => {
    expect(getTextModuleRhythmStyle({ lineHeight: "cozy", paragraphGap: "wide" })).toBeUndefined();
  });
});

describe("getSectionWidthStyle", () => {
  const section = (over: Record<string, unknown>) =>
    ({ widthMode: "contained", widthPercent: "100", ...over }) as unknown as BuilderTemplateSection;

  it("returns no width constraint for a full-width contained-100 section", () => {
    expect(getSectionWidthStyle(section({}))).toEqual({});
    expect(getSectionWidthStyle(section({ widthMode: "full-width", widthPercent: "50" }))).toEqual({});
  });

  it("narrows and centers a contained section below 100%", () => {
    const style = getSectionWidthStyle(section({ widthPercent: "75" }));
    expect(style.maxWidth).toBe("75%");
    expect(style.marginLeft).toBe("auto");
    expect(style.marginRight).toBe("auto");
  });

  it("clamps out-of-range widthPercent into the 25–100 band", () => {
    expect(getSectionWidthStyle(section({ widthPercent: "5" })).maxWidth).toBe("25%");
    expect(getSectionWidthStyle(section({ widthPercent: "250" }))).toEqual({});
  });
});

describe("Width: Boxed (SC-1096)", () => {
  it("stops the row at the content width, with its side margins measured from there", () => {
    const boxed = { widthMode: "boxed", widthPercent: "50", marginLeft: "36", marginRight: "0" } as unknown as BuilderTemplateSection;
    const style = getSectionHorizontalMarginStyle(boxed);
    expect(style.marginLeft).toBe("calc(max(0px, (100% - var(--bx-content-width, 100%)) / 2) + 36px)");
    expect(style.marginRight).toBe("calc(max(0px, (100% - var(--bx-content-width, 100%)) / 2) + 0px)");
    expect(getSectionWidthStyle(boxed)).toEqual({});
  });

  it("survives a save, and anything unknown is still contained", () => {
    const save = (widthMode: string) =>
      normalizeLayoutSections([{ ...createEmptySection("single"), widthMode }]).map((row) => row.widthMode);
    expect(save("boxed")).toEqual(["boxed"]);
    expect(save("full-width")).toEqual(["full-width"]);
    expect(save("sideways")).toEqual(["contained"]);
  });
});

describe("buildClonedPageCreatePayload", () => {
  const makeSource = () => ({
    id: "page-1",
    name: "Image TEST",
    slug: "test-image",
    templateId: "tpl-1",
    themeId: "theme-abc",
    theme: {
      typography: {
        fonts: { heading: "Georgia", body: "Arial", mono: "" },
        scale: { baseSize: 16, ratio: 1.25, baseLineHeight: 1.5 },
        colors: { text: "#111111", heading: "#000000", muted: "#888888", link: "#0000ff", linkHover: "#0000cc", selection: "" },
        elements: {}
      }
    },
    pageBackground: { mode: "color" as const, color: "#ffffff", color2: "#ffffff", imageUrl: "", styleKey: "" as const },
    layoutSections: [
      {
        id: "section-1",
        title: "Section",
        layout: "single" as const,
        alignment: "left" as const,
        marginTop: "0",
        marginBottom: "0",
        mobileHidden: "",
        desktopHidden: "",
        mobileLayout: "stack" as const,
        background: { mode: "none" as const, color: "#ffffff", color2: "#ffffff", imageUrl: "", styleKey: "" as const },
        cellBackgrounds: {},
        cellPadding: {},
        cellVerticalMargin: {},
        cellMobileHidden: {},
        cellBorderWidth: {},
        cellBorderColor: {},
        cellBorderRadius: {},
        modules: [
          {
            id: "module-1",
            type: "heading" as const,
            column: "main",
            name: "Heading",
            text: "Hello",
            settings: {}
          }
        ]
      }
    ],
    createdAt: "",
    updatedAt: "",
    isPublished: true
  });

  it("assigns a unique slug and fresh section/module ids", () => {
    const source = makeSource();
    const payload = buildClonedPageCreatePayload(source, [source, { ...source, id: "page-2", slug: "test-image-copy" }]);

    expect(payload.name).toBe("Image TEST Copy");
    expect(payload.slug).toBe("test-image-copy-2");
    expect(payload.layoutSections[0]?.id).not.toBe("section-1");
    expect(payload.layoutSections[0]?.modules[0]?.id).not.toBe("module-1");
  });

  it("inherits templateId, templateKind, themeId, and theme from source", () => {
    const source = makeSource();
    const payload = buildClonedPageCreatePayload(source, [source]);

    expect(payload.templateId).toBe("tpl-1");
    expect(payload.templateKind).toBe("modular");
    expect(payload.themeId).toBe("theme-abc");
    expect(payload.theme?.typography.fonts.heading).toBe("Georgia");
    expect(payload.theme).not.toBe(source.theme);
  });

  it("omits themeId when source has none", () => {
    const source = { ...makeSource(), themeId: undefined };
    const payload = buildClonedPageCreatePayload(source, [source]);
    expect(payload.themeId).toBeUndefined();
  });

  it("keeps the page's Back to top switch on the copy (SC-864)", () => {
    const source = { ...makeSource(), pageOptions: { backToTop: true } };
    const payload = buildClonedPageCreatePayload(source, [source]);
    expect(payload.pageOptions).toEqual({ backToTop: true });
    expect(payload.pageOptions).not.toBe(source.pageOptions);
  });

  it("sends no pageOptions when the source has every switch off", () => {
    const source = makeSource();
    const payload = buildClonedPageCreatePayload(source, [source]);
    expect("pageOptions" in payload).toBe(false);
  });
});

describe("getImageOverlayStyle", () => {
  it("moves center-anchored overlays down when Y offset is negative", () => {
    const style = getImageOverlayStyle({
      overlayAnchor: "center",
      offsetX: "-45",
      offsetY: "-300"
    });

    expect(style.transform).toBe("translate(-50%, -50%) translate(-45px, 300px)");
  });

  it("moves center-anchored overlays up when Y offset is positive", () => {
    const style = getImageOverlayStyle({
      overlayAnchor: "center",
      offsetY: "120"
    });

    expect(style.transform).toBe("translate(-50%, -50%) translate(0px, -120px)");
  });
});

describe("getSpeechBubbleModuleStyle", () => {
  it("nudges speech bubbles using signed horizontal and vertical offsets", () => {
    const style = getSpeechBubbleModuleStyle({
      offsetX: "24",
      offsetY: "-40"
    });

    expect(style.transform).toBe("translate(24px, 40px)");
    expect(style.zIndex).toBe(10);
  });

  it("leaves transform unset when both offsets are zero", () => {
    const style = getSpeechBubbleModuleStyle({
      offsetX: "0",
      offsetY: "0"
    });

    expect(style.transform).toBeUndefined();
  });

  it("applies container width and minimum height variables in embedded layout", () => {
    const style = getSpeechBubbleModuleStyle(
      {
        containerWidth: "640",
        containerHeight: "220"
      },
      "embedded"
    );

    expect(style.width).toBe("min(640px, 100%)");
    expect(style.maxWidth).toBe("min(640px, 100%)");
    expect(style["--speech-bubble-container-width"]).toBe("640px");
    expect(style["--speech-bubble-container-min-height"]).toBe("220px");
  });

  it("uses viewport cap for overlay layout (game / full-screen events)", () => {
    const style = getSpeechBubbleModuleStyle(
      {
        containerWidth: "720"
      },
      "overlay"
    );

    expect(style.width).toBe("min(720px, calc(100vw - 48px))");
    expect(style.maxWidth).toBe("min(720px, calc(100vw - 48px))");
  });

  it("omits minimum height when container height is zero", () => {
    const style = getSpeechBubbleModuleStyle({
      containerWidth: "520",
      containerHeight: "0"
    });

    expect(style["--speech-bubble-container-width"]).toBe("520px");
    expect(style["--speech-bubble-container-min-height"]).toBeUndefined();
  });
});

describe("getSpeechBubbleBodyStyle", () => {
  it("sets min-height when container height is configured", () => {
    expect(getSpeechBubbleBodyStyle({ containerHeight: "180" })).toMatchObject({
      width: "100%",
      minHeight: "180px",
      boxSizing: "border-box",
      "--speech-bubble-bg": "#ffffff"
    });
  });

  it("always spans the outer shell width", () => {
    expect(getSpeechBubbleBodyStyle({ containerHeight: "0", backgroundColor: "#f8fdff" })).toMatchObject({
      width: "100%",
      boxSizing: "border-box",
      "--speech-bubble-bg": "#f8fdff"
    });
  });
});

describe("getHeadingModuleStyle", () => {
  it("nudges headings using signed horizontal and vertical offsets", () => {
    const style = getHeadingModuleStyle({
      fontSize: "32",
      horizontalOffset: "12",
      verticalOffset: "8"
    });

    expect(style.transform).toBe("translate(12px, -8px)");
    expect(style.position).toBe("relative");
    expect(style.marginBottom).toBe("-8px");
  });

  it("zeros default heading margins so h3–h6 presets do not inherit browser spacing", () => {
    const style = getHeadingModuleStyle({ fontSize: "14" });

    expect(style.margin).toBe(0);
  });
});

describe("module width styles", () => {
  it("clamps poll module width to supported percentages", () => {
    expect(getModuleWidthStyle({ size: "66" })).toEqual({
      width: "66%",
      maxWidth: "100%",
      boxSizing: "border-box"
    });
  });

  it("aligns undersized poll modules within the column", () => {
    expect(getModuleWidthShellStyle({ size: "75", alignment: "center" })).toMatchObject({
      width: "75%",
      alignSelf: "center"
    });
    expect(getModuleWidthShellStyle({ size: "100", alignment: "left" })).toMatchObject({
      width: "100%",
      alignSelf: "stretch"
    });
  });
});

describe("getThemeRootVars", () => {
  it("emits no custom properties for a default (no-op) theme", () => {
    expect(getThemeRootVars(createDefaultTheme())).toEqual({});
    expect(getThemeRootVars(undefined)).toEqual({});
  });

  it("resolves font keys to stacks and emits set colors only", () => {
    const vars = getThemeRootVars(
      normalizeTheme({
        typography: {
          fonts: { heading: "oswald", body: "lora", mono: "" },
          colors: { text: "#214c71", link: "#0f4f8f" }
        }
      })
    ) as Record<string, string>;

    expect(vars["--bx-font-heading"]).toBe("'Oswald', 'Arial Narrow', sans-serif");
    expect(vars["--bx-font-body"]).toBe("'Lora', Georgia, serif");
    expect(vars).not.toHaveProperty("--bx-font-mono");
    expect(vars["--bx-text"]).toBe("#214c71");
    expect(vars["--bx-link"]).toBe("#0f4f8f");
    expect(vars).not.toHaveProperty("--bx-heading");
  });

  it("derives the H1–H6 scale from baseSize × ratio^(6 − level)", () => {
    const vars = getThemeRootVars(
      normalizeTheme({
        typography: { scale: { baseSize: 16, ratio: 1.25, baseLineHeight: 1.5 } }
      })
    ) as Record<string, string>;

    expect(vars["--bx-size-base"]).toBe("16px");
    expect(vars["--bx-line-base"]).toBe("1.5");
    expect(vars["--bx-size-h6"]).toBe("16px"); // ratio^0
    expect(vars["--bx-size-h5"]).toBe("20px"); // 16 × 1.25
    expect(vars["--bx-size-h1"]).toBe("48.83px"); // 16 × 1.25^5, rounded
  });

  it("omits the derived scale unless both baseSize and ratio are set", () => {
    const vars = getThemeRootVars(
      normalizeTheme({ typography: { scale: { baseSize: 18, ratio: 0, baseLineHeight: 0 } } })
    ) as Record<string, string>;

    expect(vars["--bx-size-base"]).toBe("18px");
    expect(vars).not.toHaveProperty("--bx-size-h1");
  });
});

describe("getBuilderThemeStyleVars", () => {
  it("emits no custom properties when styles are absent", () => {
    expect(getBuilderThemeStyleVars(undefined)).toEqual({});
  });

  it("maps saved theme margins and container tokens to shell CSS variables", () => {
    const vars = getBuilderThemeStyleVars(
      buildBuilderThemeStyles({
        primaryColor: "#0b82d4",
        backgroundColor: "#f5fbff",
        accentColor: "#1a4f81",
        borderThickness: 2,
        borderRadius: 16,
        containerBlur: 4,
        contrastLevel: 20,
        topMargin: 12,
        bottomMargin: 24,
        sideMargins: 80,
      })
    ) as Record<string, string>;

    expect(vars["--bx-theme-padding-top"]).toBe("12px");
    expect(vars["--bx-theme-padding-bottom"]).toBe("24px");
    expect(vars["--bx-theme-padding-inline"]).toBe("80px");
    expect(vars["--lp-border-thickness"]).toBe("2px");
    expect(vars["--lp-radius"]).toBe("16px");
    expect(vars["--lp-blur"]).toBe("4px");
    expect(vars["--lp-backdrop"]).toBe("blur(4px)");
    expect(vars["--lp-filter"]).toBe("contrast(1.2)");
    expect(vars["--lp-accent"]).toBe("#1a4f81");
    expect(vars).not.toHaveProperty("--lp-background");
    expect(vars).not.toHaveProperty("paddingTop");
  });
});

describe("getBuilderThemePageMarginStyle", () => {
  it("returns empty styles when theme styles are absent", () => {
    expect(getBuilderThemePageMarginStyle(undefined)).toEqual({});
  });

  it("maps saved theme margins to content-wrapper padding", () => {
    const style = getBuilderThemePageMarginStyle(
      buildBuilderThemeStyles({
        topMargin: 12,
        bottomMargin: 24,
        sideMargins: 80,
      })
    ) as Record<string, string>;

    expect(style.paddingTop).toBe("12px");
    expect(style.paddingBottom).toBe("24px");
    expect(style.paddingLeft).toBe("80px");
    expect(style.paddingRight).toBe("80px");
    expect(style["--bx-theme-padding-top"]).toBe("12px");
    expect(style["--bx-theme-padding-bottom"]).toBe("24px");
    expect(style["--bx-theme-padding-inline"]).toBe("80px");
  });
});

describe("buildBuilderThemeStyles", () => {
  it("reads margin fields from snake_case theme rows", () => {
    const styles = buildBuilderThemeStyles({
      top_margin: 12,
      bottom_margin: 24,
      side_margins: 80,
    });

    expect(styles?.topMargin).toBe(12);
    expect(styles?.bottomMargin).toBe(24);
    expect(styles?.sideMargins).toBe(80);
  });

  it("falls back to typography.pageLayout when margin columns are zero", () => {
    const styles = buildBuilderThemeStyles({
      top_margin: 0,
      bottom_margin: 0,
      side_margins: 0,
      typography: {
        fonts: { heading: "", body: "", mono: "" },
        scale: { baseSize: 0, ratio: 0, baseLineHeight: 0 },
        colors: {
          text: "",
          heading: "",
          muted: "",
          link: "",
          linkHover: "",
          selection: "",
        },
        elements: {},
        pageLayout: {
          topMargin: 12,
          bottomMargin: 24,
          sideMargins: 80,
        },
      },
    });

    expect(styles?.topMargin).toBe(12);
    expect(styles?.bottomMargin).toBe(24);
    expect(styles?.sideMargins).toBe(80);
  });
});

describe("resolveThemePageBackground", () => {
  it("uses theme Styles background instead of palette Background", () => {
    const resolved = resolveThemePageBackground({
      pageBackground: {
        mode: "color",
        color: "#ff4400",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      backgroundColor: "#f5fbff",
    });

    expect(resolved.mode).toBe("color");
    expect(resolved.color).toBe("#ff4400");
  });

  it("does not fall back to palette Background when Styles background is unset", () => {
    const resolved = resolveThemePageBackground({
      pageBackground: {
        mode: "none",
        color: "#ffffff",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      backgroundColor: "#f5fbff",
    });

    expect(resolved.mode).toBe("color");
    expect(resolved.color).toBe("#f5fbff");
  });

  it("falls back to default palette background when Styles and palette are unset", () => {
    const resolved = resolveThemePageBackground({
      pageBackground: {
        mode: "none",
        color: "#ffffff",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      backgroundColor: "",
    });

    expect(resolved.mode).toBe("color");
    expect(resolved.color).toBe("#f5fbff");
  });
});

describe("promoteThemeStylesPageBackground", () => {
  it("promotes mode none with a custom color (theme picker often leaves mode unset)", () => {
    const promoted = promoteThemeStylesPageBackground({
      mode: "none",
      color: "#ceedf8",
      color2: "#eaf4ff",
      imageUrl: "",
      styleKey: "",
      opacity: 100,
    });
    expect(promoted?.mode).toBe("color");
    expect(promoted?.color).toBe("#ceedf8");
  });

  it("returns null for a truly unset theme styles background", () => {
    expect(
      promoteThemeStylesPageBackground({
        mode: "none",
        color: "#ffffff",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      })
    ).toBeNull();
  });
});

describe("coerceThemeShellBackgroundSource", () => {
  it("promotes theme Styles color saved without mode", () => {
    const coerced = coerceThemeShellBackgroundSource({
      stylesPageBackground: {
        color: "#fff5db",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      backgroundColor: "#f5fbff",
    });
    expect(coerced?.stylesPageBackground?.mode).toBe("color");
    expect(coerced?.stylesPageBackground?.color).toBe("#fff5db");
  });

  it("reads stylesPageBackground from legacy pageBackground field on theme", () => {
    expect(
      readThemeStylesPageBackground({
        pageBackground: {
          mode: "color",
          color: "#ceedf8",
          color2: "#eaf4ff",
          imageUrl: "",
          styleKey: "",
          opacity: 100,
        },
      })?.color
    ).toBe("#ceedf8");
  });
});

describe("resolveShellPageBackground", () => {
  it("inherits theme Styles background when page background is none", () => {
    const resolved = resolveShellPageBackground(
      {
        mode: "none",
        color: "#ffffff",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      {
        pageBackground: {
          mode: "color",
          color: "#2244aa",
          color2: "#eaf4ff",
          imageUrl: "",
          styleKey: "",
          opacity: 100,
        },
        backgroundColor: "#f5fbff",
      }
    );

    expect(resolved.mode).toBe("color");
    expect(resolved.color).toBe("#2244aa");
  });

  it("uses page custom background when set, ignoring theme Styles", () => {
    const resolved = resolveShellPageBackground(
      {
        mode: "color",
        color: "#ff0000",
        color2: "#ffffff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      {
        pageBackground: {
          mode: "color",
          color: "#2244aa",
          color2: "#eaf4ff",
          imageUrl: "",
          styleKey: "",
          opacity: 100,
        },
        backgroundColor: "#f5fbff",
      }
    );

    expect(resolved.color).toBe("#ff0000");
  });

  it("treats explicit page none as cleared even when a stale color remains in storage", () => {
    const resolved = resolveShellPageBackground(
      {
        mode: "none",
        color: "#0b82d4",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      {
        pageBackground: {
          mode: "color",
          color: "#ceedf8",
          color2: "#eaf4ff",
          imageUrl: "",
          styleKey: "",
          opacity: 100,
        },
        backgroundColor: "#fff5db",
      }
    );

    expect(resolved.color).toBe("#ceedf8");
  });

  it("inherits theme Styles color when page is none and theme mode was not committed", () => {
    const resolved = resolveShellPageBackground(
      {
        mode: "none",
        color: "#ffffff",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      {
        stylesPageBackground: {
          mode: "none",
          color: "#ceedf8",
          color2: "#eaf4ff",
          imageUrl: "",
          styleKey: "",
          opacity: 100,
        },
        backgroundColor: "#fff5db",
      }
    );

    expect(resolved.mode).toBe("color");
    expect(resolved.color).toBe("#ceedf8");
  });

  it("falls back to palette Background when page and Styles backgrounds are unset", () => {
    const resolved = resolveShellPageBackground(
      {
        mode: "none",
        color: "#ffffff",
        color2: "#eaf4ff",
        imageUrl: "",
        styleKey: "",
        opacity: 100,
      },
      {
        pageBackground: {
          mode: "none",
          color: "#ffffff",
          color2: "#eaf4ff",
          imageUrl: "",
          styleKey: "",
          opacity: 100,
        },
        backgroundColor: "#fff5db",
      }
    );

    expect(resolved.mode).toBe("color");
    expect(resolved.color).toBe("#fff5db");
  });
});

describe("getThemeShellBackgroundSeedColor", () => {
  it("returns theme Styles shell color, not palette Background", () => {
    expect(
      getThemeShellBackgroundSeedColor({
        pageBackground: { mode: "color", color: "#2244aa", color2: "", imageUrl: "", styleKey: "", opacity: 100 },
        backgroundColor: "#f5fbff",
      })
    ).toBe("#2244aa");
  });

  it("returns palette Background when Styles Page Background is unset", () => {
    expect(
      getThemeShellBackgroundSeedColor({
        pageBackground: { mode: "none", color: "", color2: "", imageUrl: "", styleKey: "", opacity: 100 },
        backgroundColor: "#f5fbff",
      })
    ).toBe("#f5fbff");
  });
});

describe("seedThemeStylesPageBackground", () => {
  const unset = {
    mode: "none" as const,
    color: "#ffffff",
    color2: "#eaf4ff",
    imageUrl: "",
    imageAssetId: "",
    styleKey: "" as const,
    opacity: 100,
  };

  it("shows the palette Background while no page background is saved", () => {
    expect(seedThemeStylesPageBackground(unset, { backgroundColor: "#ff0000" }).color).toBe("#ff0000");
  });

  it("keeps an opacity-only edit on the palette colour instead of white", () => {
    const seeded = seedThemeStylesPageBackground(unset, { backgroundColor: "#ff0000" });
    // What the picker commits when the operator drags opacity and nothing else.
    const committed = finalizeThemeStylesPageBackground({ ...seeded, mode: "color", opacity: 70 });
    expect(committed.color).toBe("#ff0000");
    expect(committed.opacity).toBe(70);
  });

  it("leaves a saved page background alone", () => {
    const saved = { ...unset, mode: "color" as const, color: "#00ff00" };
    expect(seedThemeStylesPageBackground(saved, { backgroundColor: "#ff0000" })).toBe(saved);
  });

  it("falls back to the default palette background when the theme has no colour", () => {
    expect(seedThemeStylesPageBackground(unset, { backgroundColor: "" }).color).toBe("#f5fbff");
  });
});

describe("getThemePaletteRoleVars", () => {
  const palette = {
    surface: "#fdfeff",
    surfaceText: "#142a4c",
    band: "#e1effa",
    bandText: "#142a4c",
    inverse: "#12294d",
    inverseText: "#eaf3fb",
    header: "#12294d",
    headerText: "#f5fafe",
    button: "#d9e62e",
    buttonText: "#12294d",
  };

  it("emits nothing at all without a palette", () => {
    // The load-bearing invariant: every site that predates the role palette
    // has no palette, so it must receive no vars and render byte-identically.
    expect(getThemePaletteRoleVars(undefined)).toEqual({});
    expect(getThemePaletteRoleVars(null)).toEqual({});
    expect(getThemePaletteRoleVars({})).toEqual({});
  });

  it("publishes each role under its own var", () => {
    const vars = getThemePaletteRoleVars(palette);
    expect(vars["--lp-surface"]).toBe("#fdfeff");
    expect(vars["--lp-band"]).toBe("#e1effa");
    expect(vars["--lp-band-text"]).toBe("#142a4c");
    expect(vars["--lp-inverse"]).toBe("#12294d");
    expect(vars["--lp-button-bg"]).toBe("#d9e62e");
    expect(vars["--lp-button-text"]).toBe("#12294d");
  });

  it("drives the nav through the var names the CSS already reads", () => {
    // The header is painted by publishing --site-nav-*, not by new CSS: the
    // navigation module only writes those inline when the operator picked a
    // colour, so a hand-styled nav still wins.
    const vars = getThemePaletteRoleVars(palette);
    expect(vars["--site-nav-bg"]).toBe("#12294d");
    expect(vars["--site-nav-link-color"]).toBe("#f5fafe");
    expect(vars["--site-nav-link-hover-bg"]).toBe("rgba(245, 250, 254, 0.16)");
  });

  it("derives a button hover shade instead of asking for one", () => {
    const vars = getThemePaletteRoleVars(palette);
    expect(vars["--lp-button-hover"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(vars["--lp-button-hover"]).not.toBe(palette.button);
  });

  it("only opens up band padding once there is a palette to band with", () => {
    expect(getThemePaletteRoleVars({ button: "#d9e62e" })["--lp-band-padding"]).toBeUndefined();
    expect(getThemePaletteRoleVars({ band: "#e1effa" })["--lp-band-padding"]).toBe("40px");
  });
});

describe("per-surface button pairs (task 86bctakk0)", () => {
  const colour = (color: string, opacity = 100) =>
    ({ mode: "color", color, color2: "", imageUrl: "", styleKey: "", opacity }) as const;
  const palette = {
    button: "#214c71",
    buttonText: "#ffffff",
    surfaceButton: "#12294d",
    surfaceButtonText: "#ffffff",
    inverseButton: "#ffffff",
    inverseButtonText: "#12294d",
  };

  it("reads a section's ground from its band role, its own colour, or a hero tint", () => {
    expect(getSectionSurfaceTone({ bandRole: "surface" })).toBe("light");
    expect(getSectionSurfaceTone({ bandRole: "band" })).toBe("light");
    expect(getSectionSurfaceTone({ bandRole: "inverse" })).toBe("dark");
    expect(getSectionSurfaceTone({ background: colour("#0b1020") })).toBe("dark");
    expect(getSectionSurfaceTone({ background: colour("#ffffff") })).toBe("light");
    expect(getSectionSurfaceTone({ background: colour("rgb(5, 8, 20)") })).toBe("dark");
    expect(getSectionSurfaceTone({ heroTinted: true })).toBe("dark");
  });

  it("says nothing where it cannot see the ground", () => {
    // A guess here could swap a button that reads for one that does not.
    expect(getSectionSurfaceTone({})).toBeUndefined();
    expect(getSectionSurfaceTone({ background: colour("#000000", 20) })).toBeUndefined();
    expect(getSectionSurfaceTone({
      background: { mode: "image", color: "", color2: "", imageUrl: "/a.png", styleKey: "" },
    })).toBeUndefined();
  });

  it("gives a dark section the dark-ground pair and a light one the light-ground pair", () => {
    expect(getSectionButtonRoleVars(palette, "dark")["--lp-button-bg"]).toBe("#ffffff");
    expect(getSectionButtonRoleVars(palette, "dark")["--lp-button-text"]).toBe("#12294d");
    expect(getSectionButtonRoleVars(palette, "light")["--lp-button-bg"]).toBe("#12294d");
    expect(getSectionButtonRoleVars(palette, "light")["--lp-button-hover"]).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("writes nothing for a theme with one button pair, so it renders unchanged", () => {
    const single = { button: "#214c71", buttonText: "#ffffff" };
    expect(getSectionButtonRoleVars(single, "dark")).toEqual({});
    expect(getSectionButtonRoleVars(single, "light")).toEqual({});
    expect(getSectionButtonRoleVars(null, "dark")).toEqual({});
    expect(getSectionButtonRoleVars(palette, undefined)).toEqual({});
  });

  it("keeps an outline theme outlined on a section with its own pair", () => {
    // Without this a section's pair painted a solid fill over the root's
    // transparent outline (#881) on every light or dark section.
    const dark = getSectionButtonRoleVars(palette, "dark", { buttonStyle: "outline" });
    expect(dark["--lp-button-bg"]).toBe("transparent");
    expect(dark["--lp-button-border"]).toBe("#ffffff");
    expect(dark["--lp-button-text"]).toBe("#ffffff");
    expect(dark["--lp-button-hover"]).toBe("#ffffff");
    expect(dark["--lp-button-hover-text"]).toBe("#12294d");
    const single = { button: "#214c71", buttonText: "#ffffff" };
    expect(getSectionButtonRoleVars(single, "dark", { buttonStyle: "outline" })).toEqual({});
  });
});

describe("getButtonModuleStyle palette defaults", () => {
  it("follows the theme's button role when no colour was picked", () => {
    const style = getButtonModuleStyle({}, { followThemePalette: true }) as Record<string, string>;
    expect(style["--btn-bg"]).toBe("var(--lp-button-bg, #214c71)");
    expect(style["--btn-color"]).toBe("var(--lp-button-text, #ffffff)");
    expect(style["--btn-bg-hover"]).toBe("var(--lp-button-hover, var(--lp-button-bg, #0f4f8f))");
  });

  it("never overrides a colour the operator actually chose", () => {
    const style = getButtonModuleStyle(
      { buttonColor: "#a64e2c", textColor: "#ffffff" },
      { followThemePalette: true }
    ) as Record<string, string>;
    expect(style.background).toBe("#a64e2c");
    expect(style["--btn-color"]).toBe("#ffffff");
  });
});

describe("theme button style (task 86bctakhj)", () => {
  it("writes nothing for a theme that sets no button style, so existing buttons are untouched", () => {
    expect(getThemeButtonVars({ button: "#d9e62e" }, null)).toEqual({});
    expect(getThemeButtonVars({ button: "#d9e62e" }, { buttonStyle: "fill" })).toEqual({});
  });

  it("outline: transparent fill, the button colour as border and text, filled on hover", () => {
    const vars = getThemeButtonVars({ button: "#ffffff", buttonText: "#111111" }, { buttonStyle: "outline" });
    expect(vars["--lp-button-bg"]).toBe("transparent");
    expect(vars["--lp-button-border"]).toBe("#ffffff");
    expect(vars["--lp-button-text"]).toBe("#ffffff");
    expect(vars["--lp-button-hover"]).toBe("#ffffff");
    expect(vars["--lp-button-hover-text"]).toBe("#111111");
  });

  it("outline wins over the palette's fill vars when the theme publishes both", () => {
    const vars = getBuilderThemeStyleVars({
      palette: { button: "#1f4d8f", buttonText: "#ffffff" },
      treatments: { buttonStyle: "outline", buttonRadius: 60 },
    } as never) as Record<string, string>;
    expect(vars["--lp-button-bg"]).toBe("transparent");
    expect(vars["--lp-button-border"]).toBe("#1f4d8f");
    expect(vars["--lp-button-radius"]).toBe("60px");
  });

  it("an outline theme with no palette still has a visible border colour", () => {
    const vars = getThemeButtonVars(null, { buttonStyle: "outline" }, "#1f4d8f");
    expect(vars["--lp-button-border"]).toBe("#1f4d8f");
    expect(vars["--lp-button-hover-text"]).toBe("#ffffff");
  });

  it("a themed button reads the theme's corners and border, unless it set its own", () => {
    const themed = getButtonModuleStyle({}, { followThemePalette: true }) as Record<string, string>;
    expect(themed.borderRadius).toBe("var(--lp-button-radius, 0px)");
    expect(themed.borderColor).toBe("var(--lp-button-border, var(--lp-button-bg, #214c71))");
    expect(themed["--btn-color-hover"]).toBe("var(--lp-button-hover-text, var(--lp-button-text, #ffffff))");
    const own = getButtonModuleStyle({ borderRadius: "0", borderColor: "#ff0000" }, { followThemePalette: true }) as Record<string, string>;
    expect(own.borderRadius).toBe("0px");
    expect(own.borderColor).toBe("#ff0000");
  });

  it("keeps the style and clamps the corners when a theme is normalised", () => {
    expect(normalizeThemeTreatments({ buttonStyle: "outline", buttonRadius: "999" })).toEqual({
      buttonStyle: "outline",
      buttonRadius: 200,
    });
    expect(normalizeThemeTreatments({ buttonStyle: "ghost", buttonRadius: "" })).toBeNull();
  });
});

describe("getButtonModuleStyle email safety", () => {
  it("keeps concrete colours for email, where var() resolves to nothing", () => {
    // builder-email-render.ts inlines this style object into email HTML, and
    // email clients do not support CSS custom properties. A var() here is a
    // button with no colour at all in Gmail.
    const style = getButtonModuleStyle({}) as Record<string, string>;
    for (const value of Object.values(style)) {
      expect(String(value)).not.toContain("var(");
    }
    expect(style.background).toBe("#214c71");
  });
});

describe("button fill opacity", () => {
  it("keeps the opacity the picker wrote, which had no key before 2026-10-09", () => {
    // The shared picker always offered an Opacity slider; applyButtonBackgroundSettings
    // dropped the value and getButtonBackgroundSettings never read one, so the
    // slider moved and snapped back to 100 on every render (task 86bcg65zu).
    const saved = applyButtonBackgroundSettings(
      {},
      { mode: "color", color: "#ff6600", color2: "#eaf4ff", imageUrl: "", styleKey: "", opacity: 40 }
    );
    expect(saved.buttonBackgroundOpacity).toBe("40");
    expect(getButtonBackgroundSettings(saved).opacity).toBe(40);
  });

  it("reads a fill saved before the key existed as fully opaque", () => {
    expect(getButtonBackgroundSettings({ buttonBackgroundMode: "color", buttonBackgroundColor: "#ff6600" }).opacity).toBe(100);
    expect(getButtonBackgroundSettings({}).opacity).toBe(100);
  });

  it("paints a half-transparent colour fill as rgba, not the solid hex", () => {
    const style = getButtonModuleStyle({
      buttonBackgroundMode: "color",
      buttonBackgroundColor: "#ff6600",
      buttonBackgroundOpacity: "50"
    }) as Record<string, string>;
    expect(style.background).toContain("rgba(");
    expect(style.background).not.toBe("#ff6600");
  });
});

describe("getPlainTextModuleStyle", () => {
  it("returns nothing when the operator has set nothing", () => {
    // Simple Text inherits by default — that is what makes it sit flush.
    // Emitting even one property here would change every module already saved.
    expect(getPlainTextModuleStyle({})).toBeUndefined();
    expect(getPlainTextModuleStyle({ variant: "plain", alignment: "left" })).toBeUndefined();
  });

  it("emits only the properties that carry a value", () => {
    const style = getPlainTextModuleStyle({ fontSize: "24" }) as Record<string, unknown>;
    expect(style).toEqual({ fontSize: "24px" });
  });

  it("maps each setting to its CSS property", () => {
    const style = getPlainTextModuleStyle({
      color: "#ff0000",
      fontSize: "18",
      fontWeight: "700",
      lineHeight: "1.4",
      letterSpacing: "2.5"
    }) as Record<string, unknown>;

    expect(style).toEqual({
      color: "#ff0000",
      fontSize: "18px",
      fontWeight: 700,
      lineHeight: 1.4,
      letterSpacing: "2.5px"
    });
  });

  it("keeps a zero letter spacing, which removes inherited tracking", () => {
    expect(getPlainTextModuleStyle({ letterSpacing: "0" })).toEqual({ letterSpacing: "0px" });
  });

  it("ignores unparseable values rather than emitting broken CSS", () => {
    expect(getPlainTextModuleStyle({ fontSize: "", fontWeight: "", lineHeight: "" })).toBeUndefined();
    expect(getPlainTextModuleStyle({ fontSize: "abc" })).toBeUndefined();
  });

  it("stays free of var() so it survives being inlined into email", () => {
    const style = getPlainTextModuleStyle({ color: "#123456", fontSize: "20" }) as Record<string, string>;
    for (const value of Object.values(style)) {
      expect(String(value)).not.toContain("var(");
    }
  });
});

describe("getTableWrapStyle", () => {
  it("leaves a full-width table alone — there is nothing to align", () => {
    // Alignment was suppressed for tables precisely because a 100%-wide table
    // is already flush both sides; the control only earns its place once Max
    // Width holds the table in.
    expect(getTableWrapStyle({ alignment: "center" })).toEqual({});
    expect(getTableWrapStyle({ alignment: "right" })).toEqual({});
  });

  it("centres a constrained table with auto margins, not text-align", () => {
    // The shared is-align-* classes use justify-self/text-align, neither of
    // which moves a block-level wrapper — this is why the table needed its own.
    expect(getTableWrapStyle({ tableMaxWidth: "600", alignment: "center" })).toEqual({
      maxWidth: "600px",
      marginLeft: "auto",
      marginRight: "auto"
    });
  });

  it("pushes a right-aligned table over with one auto margin", () => {
    expect(getTableWrapStyle({ tableMaxWidth: "600", alignment: "right" })).toEqual({
      maxWidth: "600px",
      marginLeft: "auto"
    });
  });

  it("adds no margins when the table is left-aligned or unset", () => {
    expect(getTableWrapStyle({ tableMaxWidth: "600" })).toEqual({ maxWidth: "600px" });
    expect(getTableWrapStyle({ tableMaxWidth: "600", alignment: "left" })).toEqual({ maxWidth: "600px" });
  });

  it("clamps Max Width the same way the two inline renderers did", () => {
    expect(getTableWrapStyle({ tableMaxWidth: "9999" })).toEqual({ maxWidth: "2000px" });
    // Garbage parses to 0, which falls back to full width rather than
    // collapsing the table to nothing. Both old copies did this too.
    expect(getTableWrapStyle({ tableMaxWidth: "abc" })).toEqual({});
    expect(getTableWrapStyle({ tableMaxWidth: "0" })).toEqual({});
  });
});

describe("image module padding", () => {
  it("puts padding inside the frame, so the picture insets and the frame does not grow", () => {
    const style = getImageModuleStyle({ verticalPadding: "12", horizontalPadding: "20" });

    expect(style.paddingTop).toBe("12px");
    expect(style.paddingBottom).toBe("12px");
    expect(style.paddingLeft).toBe("20px");
    expect(style.paddingRight).toBe("20px");
    // Width stays the frame's width because the box measures border-to-border.
    expect(style.boxSizing).toBe("border-box");
  });

  it("defaults to no padding, so an untouched image is unchanged", () => {
    const style = getImageModuleStyle({});

    expect(style.paddingTop).toBe("0px");
    expect(style.paddingLeft).toBe("0px");
  });

  it("clamps a padding the operator could not have typed by hand", () => {
    expect(getImageModuleStyle({ verticalPadding: "9999" }).paddingTop).toBe("160px");
    expect(getImageModuleStyle({ verticalPadding: "-40" }).paddingTop).toBe("0px");
    expect(getImageModuleStyle({ verticalPadding: "abc" }).paddingTop).toBe("0px");
  });
});

describe("image Max Width (task 86bcebvg9)", () => {
  const url = "https://pics.test/fb.png";

  it("caps the frame in pixels on top of Width's share of the column", () => {
    const style = getImageModuleStyle({ url, size: "100", maxWidthPx: "24" });
    expect(style.width).toBe("min(100%, 24px)");
    // The natural-size cap is still there: Max Width only ever narrows.
    expect(style.maxWidth).toBe("max-content");
  });

  it("keeps Width's percentage inside the cap", () => {
    expect(getImageModuleStyle({ url, size: "50", maxWidthPx: "300" }).width).toBe("min(50%, 300px)");
  });

  it("is off when blank, unparseable or out of range — Width alone, as before", () => {
    for (const maxWidthPx of [undefined, "", "abc", "0", "-5", "12.5", "99999"]) {
      const settings: Record<string, string> = { url, size: "100" };
      if (maxWidthPx !== undefined) settings.maxWidthPx = maxWidthPx;
      expect(getImageMaxWidthPx(settings)).toBeNull();
      expect(getImageModuleStyle(settings).width).toBe("100%");
    }
  });

  it("does not shrink the empty drop target", () => {
    expect(getImageModuleStyle({ size: "100", maxWidthPx: "24" }).width).toBe("100%");
  });
});

describe("container blur of zero", () => {
  /*
   * `backdrop-filter: blur(0px)` looks like nothing and behaves like a
   * containing block: any value other than `none` captures every
   * position:fixed descendant. Container Blur defaults to 0, so until
   * 2026-08-17 every themed column on every page silently trapped anything
   * fixed inside it. The proximity module asked for the centre of the window
   * and landed at the centre of whichever cell it sat in.
   */
  it("emits the keyword none, never a zero-radius blur", () => {
    const vars = getBuilderThemeStyleVars({ containerBlur: 0 } as never) as Record<string, string>;
    expect(vars["--lp-backdrop"]).toBe("none");
  });

  it("emits none when the setting is absent or unparseable", () => {
    for (const styles of [{}, { containerBlur: "" }, { containerBlur: "wide" }]) {
      const vars = getBuilderThemeStyleVars(styles as never) as Record<string, string>;
      expect(vars["--lp-backdrop"]).toBe("none");
    }
  });

  it("still emits a real filter when somebody actually wants blur", () => {
    const vars = getBuilderThemeStyleVars({ containerBlur: 9 } as never) as Record<string, string>;
    expect(vars["--lp-backdrop"]).toBe("blur(9px)");
  });
});

describe("getCellContentAlignmentStyle", () => {
  it("publishes the cell's horizontal alignment as a variable a stretched module can read (86bbzxx09)", () => {
    const right = getCellContentAlignmentStyle("right", "top") as Record<string, string>;
    expect(right.alignItems).toBe("flex-end");
    expect(right["--cell-h-align"]).toBe("flex-end");
    expect((getCellContentAlignmentStyle("center", "middle") as Record<string, string>)["--cell-h-align"]).toBe("center");
  });

  it("stays empty at the left/top default, so an untouched cell is not turned into a flex column", () => {
    expect(getCellContentAlignmentStyle("left", "top")).toEqual({});
  });
});
