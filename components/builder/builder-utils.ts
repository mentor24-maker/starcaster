import type { CSSProperties } from "react";
import { getButtonGlowShadow } from "@/lib/builder-button-glow";
import { getCarouselImageShadow } from "@/lib/builder-carousel-image-frame";
import { getImageShapeFrameStyle } from "@/lib/image-shape";
import { googleFontStack } from "@/lib/builder-google-fonts";
import { libraryFontStack } from "@/lib/builder-library-fonts";
import { getModuleTrigger } from "@/lib/module-trigger";
import type {
  BackgroundSettings,
  BuilderPageRecord,
  BuilderTemplateKind,
  BuilderTemplateModule,
  BuilderTemplateRecord,
  BuilderTemplateSection,
  BuilderTheme,
  BuilderThemePalette,
  BuilderThemeTreatments,
  BuilderThemeHeroBanner
} from "@/lib/builder-template";
import {
  normalizeThemePalette,
  normalizeThemeTreatments,
  normalizeThemeHeroBanner
} from "@/lib/builder-template";
import type { BuilderEmailFunction } from "@/lib/builder-email-template";
import { clampBuilderOpacity, normalizeBuilderHexColor } from "@/lib/builder-hex-color";
import {
  PLAYER_GAME_FLOATING_IMAGE_LAYER_Z_INDEX,
  resolveGameOverlayContentZIndex
} from "@/lib/game-overlay-layer";
import {
  createDefaultBackgroundSettings,
  createDefaultTheme,
  finalizeBackgroundSettings,
  promoteThemeStylesPageBackground,
  finalizeThemeStylesPageBackground,
  getBuilderBackgroundLayerOpacity,
  getBuilderBackgroundStyle,
  getLayoutColumns,
  getLayoutColumnPercents,
  getLayoutGridTemplate,
  normalizeBackgroundMode,
  normalizeBackgroundSettings,
  normalizeBuilderAssetUrl,
  resolvePublicBuilderAssetUrl,
  normalizeModuleZIndexValue,
  normalizeSignedOffsetValue,
  normalizeSpacingValue
} from "@/lib/builder-template";
import type { BuilderDraft } from "./builder-types";

export function createDraftFromTemplate(template?: BuilderTemplateRecord | null): BuilderDraft {
  if (!template) {
    return {
      id: "",
      name: "",
      templateKind: "modular",
      emailFunction: "",
      pageBackground: createDefaultBackgroundSettings(),
      theme: createDefaultTheme(),
      layoutSections: []
    };
  }

  return {
    id: template.id,
    name: template.name,
    templateKind: template.templateKind,
    emailFunction: template.emailFunction,
    pageBackground: template.pageBackground,
    theme: template.theme,
    layoutSections: template.layoutSections
  };
}

export function createDraftFromPage(page?: BuilderPageRecord | null): BuilderDraft {
  if (!page) {
    return {
      id: "",
      name: "",
      templateKind: "modular",
      emailFunction: "",
      pageBackground: createDefaultBackgroundSettings(),
      theme: createDefaultTheme(),
      layoutSections: []
    };
  }

  return {
    id: page.id,
    name: page.name,
    templateKind: "modular",
    emailFunction: "",
    pageBackground: page.pageBackground,
    theme: page.theme,
    layoutSections: page.layoutSections
  };
}

/**
 * Column keys are persisted identifiers ("left", "col4"), not display text.
 * The named three read fine as-is; the wide-row keys get their human
 * spelling — "col4" shows as "column 4".
 */
export function formatColumnName(column: string): string {
  const wide = /^col(\d+)$/.exec(column);
  return wide ? `column ${wide[1]}` : column;
}

export function getAlignmentClass(alignment: "left" | "center" | "right") {
  if (alignment === "center") {
    return "is-align-center";
  }

  if (alignment === "right") {
    return "is-align-right";
  }

  return "is-align-left";
}

export function getModuleAlignment(settings: Record<string, string>): "left" | "center" | "right" {
  const alignment = settings.alignment;

  if (alignment === "center" || alignment === "right") {
    return alignment;
  }

  return "left";
}

/**
 * Container content alignment (cellHAlign/cellVAlign). Returns a flex-column
 * style aligning everything inside the cell; empty for the left/top default
 * so untouched containers keep normal block stacking.
 */
export function getCellContentAlignmentStyle(hAlign: string, vAlign: string): CSSProperties {
  const horizontal = hAlign === "center" || hAlign === "right" ? hAlign : "left";
  const vertical = vAlign === "center" || vAlign === "middle" ? "center" : vAlign === "bottom" ? "bottom" : "top";

  if (horizontal === "left" && vertical === "top") {
    return {};
  }

  const alignItems = horizontal === "center" ? "center" : horizontal === "right" ? "flex-end" : "stretch";
  return {
    display: "flex",
    flexDirection: "column",
    alignItems,
    justifyContent: vertical === "center" ? "center" : vertical === "bottom" ? "flex-end" : "flex-start",
    // The cell's alignment, readable by a module that must NOT take it as a
    // flex item (task 86bbzxx09). A form module is forced to `align-self:
    // stretch` so it never collapses to content width; its own box then reads
    // this to sit at the cell's edge instead of always at the left.
    ["--cell-h-align" as string]: alignItems
  } as CSSProperties;
}

/**
 * The four sides of one spacing box, each falling back to the vertical /
 * horizontal PAIR the Builder used before 2026-08-11.
 *
 * Every object spells its spacing the same way now — row, cell, module, for
 * both margin and padding (operator: "standardize all objects on the
 * Top/Bottom/Left/Right model"). Reading the legacy pair here as well as in
 * the normalizer is deliberate: a page that has not been re-saved still
 * renders from its old keys, so nothing moves while the data catches up.
 */
export function getFourSideValues(
  settings: Record<string, string>,
  prefix: "margin" | "padding",
  legacyVerticalKey: string,
  legacyHorizontalKey: string,
  fallback = "0",
  max = 160
) {
  const vertical = settings[legacyVerticalKey];
  const horizontal = settings[legacyHorizontalKey];
  const side = (key: string, legacy: string | undefined) =>
    `${normalizeSpacingValue(settings[key] ?? legacy, fallback, 0, max)}px`;

  return {
    [`${prefix}Top`]: side(`${prefix}Top`, vertical),
    [`${prefix}Bottom`]: side(`${prefix}Bottom`, vertical),
    [`${prefix}Left`]: side(`${prefix}Left`, horizontal),
    [`${prefix}Right`]: side(`${prefix}Right`, horizontal)
  } as CSSProperties;
}

/** A module's margin — the space OUTSIDE it, on all four sides. */
export function getModuleOuterSpacingStyle(settings: Record<string, string>): CSSProperties {
  return getFourSideValues(settings, "margin", "verticalMargin", "horizontalMargin");
}

/** A module's padding — the space INSIDE it, on all four sides. */
export function getModuleInnerSpacingStyle(settings: Record<string, string>): CSSProperties {
  return getFourSideValues(settings, "padding", "verticalPadding", "horizontalPadding");
}

/** The Table module's Max Width, clamped, or undefined for "full width". */
export function getTableMaxWidth(settings: Record<string, string>): number | undefined {
  if (!settings.tableMaxWidth) return undefined;
  return Math.min(2000, Math.max(0, Number.parseInt(settings.tableMaxWidth, 10) || 0));
}

/**
 * Where a Table sits in its column.
 *
 * Alignment only has anything to move while Max Width holds the table in from
 * the full width — a 100%-wide table is already flush on both sides, which is
 * why the shared `is-align-*` classes were suppressed for tables and the
 * control was missing from the editor entirely (S2/C7, fixed 2026-08-11).
 * Those classes work on `justify-self`/`text-align`, neither of which moves a
 * block-level wrapper, so this does it with auto margins instead.
 *
 * Shared by both table surfaces — the page renderer (TableModulePreview) and
 * the module card's thumbnail — so the card cannot drift from the page.
 */
export function getTableWrapStyle(settings: Record<string, string>): CSSProperties {
  const maxWidth = getTableMaxWidth(settings);
  const style: CSSProperties = maxWidth ? { maxWidth: `${maxWidth}px` } : {};
  if (!maxWidth) return style;

  const alignment = getModuleAlignment(settings);
  if (alignment === "center") return { ...style, marginLeft: "auto", marginRight: "auto" };
  if (alignment === "right") return { ...style, marginLeft: "auto" };
  return style;
}

export function getSplitVerticalMarginStyle(top: unknown, bottom: unknown): CSSProperties {
  return {
    marginTop: `${normalizeSpacingValue(top, "0", 0, 160)}px`,
    marginBottom: `${normalizeSpacingValue(bottom, "0", 0, 160)}px`
  };
}

export function getSectionMarginStyle(section: BuilderTemplateSection): CSSProperties {
  return getSplitVerticalMarginStyle(section.marginTop, section.marginBottom);
}

/**
 * The Top/Bottom Padding a row carries when nobody has changed it. Shared with
 * `getSectionBandPaddingStyle` below rather than written twice, because those
 * two have to agree on what "he never touched this" means — and the serializer
 * stamps this number onto every stored row, so the value IS the only signal.
 */
export const BUILDER_SECTION_DEFAULT_PADDING = "18";

/**
 * Space inside the row, above and below its columns. Emitted as a custom
 * property rather than a plain `padding-block` on purpose: the mobile
 * stylesheet still overrides the shorthand under 900px, which an inline
 * padding would silently outrank and freeze desktop spacing onto phones.
 */
export function getSectionPaddingStyle(section: BuilderTemplateSection): CSSProperties {
  const top = normalizeSpacingValue(section.paddingTop, BUILDER_SECTION_DEFAULT_PADDING, 0, 160);
  const bottom = normalizeSpacingValue(section.paddingBottom, BUILDER_SECTION_DEFAULT_PADDING, 0, 160);
  const left = normalizeSpacingValue(section.paddingLeft, "0", 0, 160);
  const right = normalizeSpacingValue(section.paddingRight, "0", 0, 160);
  return {
    "--builder-section-padding-top": `${top}px`,
    "--builder-section-padding-bottom": `${bottom}px`,
    // Side padding is ADDED to the content-width inset by the stylesheet, not
    // substituted for it — see `--builder-section-padding-inline`. Emitted only
    // when set, so an untouched row keeps the exact inset it has today.
    ...(Number(left) > 0 ? { "--builder-section-padding-left": `${left}px` } : {}),
    ...(Number(right) > 0 ? { "--builder-section-padding-right": `${right}px` } : {})
  } as CSSProperties;
}

/**
 * The theme band's vertical spacing, for a row that has no background of its
 * own — as a DEFAULT the operator's own Top/Bottom Padding outranks.
 *
 * It used to be written as an inline `padding-top` / `padding-bottom` on the
 * row, and an inline padding beats the stylesheet rule that reads the
 * operator's `--builder-section-padding-top` — so on a themed page his Top and
 * Bottom Padding did nothing at all on any backgroundless row, and the phone
 * and tablet rules for that row could not reach it either. Measured on
 * 2026-09-15 at 1440px: Top Padding 18 gave a computed `--builder-section-
 * padding-top` of 18px and a computed `padding-top` of 0px.
 *
 * So the band writes the SAME custom property instead, one level further down
 * the cascade: it replaces the row's default with `var(--lp-band-padding)` and
 * gets out of the way the moment he sets a number of his own. A row he never
 * touched renders byte-identically to before — the value reaching `padding-top`
 * is the same `var(--lp-band-padding, 0px)`, at every screen width.
 *
 * "He set a number" can only mean "it differs from the default", because the
 * serializer stamps `paddingTop: "18"` onto every row it normalizes, so an
 * untouched row and a row he deliberately set to 18 are the same bytes. The
 * cost is that 18 exactly cannot be chosen on a themed backgroundless row; it
 * is the same trade `--builder-section-padding-left` already makes above.
 *
 * Must be applied AFTER `getSectionPaddingStyle` in the same style object —
 * they write the same two properties, and this one is the fallback.
 */
export function getSectionBandPaddingStyle(section: BuilderTemplateSection): CSSProperties {
  const bandPadding = "var(--lp-band-padding, 0px)";
  const top = normalizeSpacingValue(section.paddingTop, BUILDER_SECTION_DEFAULT_PADDING, 0, 160);
  const bottom = normalizeSpacingValue(section.paddingBottom, BUILDER_SECTION_DEFAULT_PADDING, 0, 160);
  return {
    ...(top === BUILDER_SECTION_DEFAULT_PADDING ? { "--builder-section-padding-top": bandPadding } : {}),
    ...(bottom === BUILDER_SECTION_DEFAULT_PADDING ? { "--builder-section-padding-bottom": bandPadding } : {})
  } as CSSProperties;
}

/**
 * Space outside the row's left and right edges.
 *
 * A full-width row already carries a negative side margin in CSS to escape the
 * page's side padding and reach the viewport edge, so a plain `margin-left`
 * here would cancel that escape and the row would silently stop being full
 * width. The calc keeps the escape and adds the operator's inset on top of it.
 */
export function getSectionHorizontalMarginStyle(section: BuilderTemplateSection): CSSProperties {
  const left = Number(normalizeSpacingValue(section.marginLeft, "0", 0, 160));
  const right = Number(normalizeSpacingValue(section.marginRight, "0", 0, 160));

  if (section.widthMode === "boxed") {
    const inset = "max(0px, (100% - var(--bx-content-width, 100%)) / 2)";
    return {
      marginLeft: `calc(${inset} + ${left}px)`,
      marginRight: `calc(${inset} + ${right}px)`
    };
  }

  if (!left && !right) return {};

  const isFullWidth = section.widthMode === "full-width";
  const edge = (value: number) =>
    isFullWidth ? `calc(${value}px - var(--bx-theme-padding-inline, 0px))` : `${value}px`;

  return {
    ...(left ? { marginLeft: edge(left) } : {}),
    ...(right ? { marginRight: edge(right) } : {})
  };
}

/**
 * Space between the row's columns. Defaults to the 16px that used to be
 * hard-coded in the renderer, so an untouched row is unchanged.
 */
export function getSectionColumnGapStyle(section: BuilderTemplateSection): CSSProperties {
  return { gap: `${normalizeSpacingValue(section.columnGap, "16", 0, 120)}px` };
}

/**
 * A floor for the row's height, so a band can be taller than the words in it.
 *
 * `{}` at 0 leaves the existing rule alone: the stylesheet's 56px floor keeps
 * an EMPTY row big enough to drop a module onto, and the renderer releases it
 * to 0 the moment the row holds something.
 */
export function getSectionMinHeightStyle(section: BuilderTemplateSection): CSSProperties {
  const minHeight = Number(normalizeSpacingValue(section.minHeight, "0", 0, 1200));

  if (!minHeight) return {};

  return { "--builder-section-min-height": `${minHeight}px` } as CSSProperties;
}

/**
 * The row's column proportions: the operator's own numbers when he has set a
 * complete set, otherwise the Layout preset.
 *
 * His numbers are emitted as `fr` rather than `%` on purpose — `fr` divides
 * what is left after the column gap, so 70/30 stays 70/30 at any gap, and a
 * set that does not add up to exactly 100 still fills the row instead of
 * leaving a slice of dead space on the right.
 */
/**
 * How wide one column is, as a percentage of the row's content width.
 *
 * An image inside a two-column row is 100% of *its column*, which is half the
 * page — but the module only knows the "100". Without this it tells the browser
 * to expect full page width and fetches a file twice as wide as the slot, which
 * is exactly what happened when the Delray home page was paired into columns
 * (2026-08-12): the layout halved, the download did not.
 *
 * Honours the operator's own Column Widths when he has set a complete set,
 * and falls back to the layout preset's proportions otherwise — the same
 * precedence `getSectionGridTemplate` uses, so the hint cannot disagree with
 * the grid it describes.
 */
export function getSectionColumnPercent(
  section: BuilderTemplateSection,
  columnKey: string
): number {
  const columns = getLayoutColumns(section.layout);
  const index = columns.indexOf(columnKey);
  if (index < 0) return 100;

  const custom = columns.map((column) =>
    Number(normalizeSpacingValue(section.columnWidths?.[column], "0", 0, 100))
  );
  if (custom.length >= 2 && custom.every((width) => width > 0)) {
    const total = custom.reduce((sum, width) => sum + width, 0);
    if (total > 0) return Math.round((custom[index] / total) * 100);
  }

  const percents = getLayoutColumnPercents(section.layout);
  return percents[index] ?? 100;
}

/**
 * A cell a third of the row wide or narrower (SC-1127). A third rounds to 33,
 * so 33 counts and 34 does not. The page editor uses this to make a module's
 * pop-out button stand out, because in a narrow cell it is the way out.
 */
export const NARROW_CELL_MAX_PERCENT = 33;

export function isNarrowCellPercent(percent: number): boolean {
  return percent <= NARROW_CELL_MAX_PERCENT;
}

/**
 * The page editor's column template: the layout preset with every track
 * wrapped in `minmax(0, …)` (task 86bcgjy02). The editor sets the template
 * inline, which overrides the stylesheet's own `minmax(0, 1fr)` guard for
 * `.builder-columns-2`, so a bare `1fr` track was held at its minimum only by
 * the cell's `min-width: 0`. This states the guard where the template is set.
 * (The clipped controls on the Normie row came from INSIDE the cell — see the
 * 86bcgjy02 rules in `_builder-react-overrides.css`.) Editor only — the live
 * page keeps `getSectionGridTemplate`.
 */
export function getEditorColumnsGridTemplate(layout: BuilderTemplateSection["layout"]): string {
  return getLayoutGridTemplate(layout)
    .split(/\s+/)
    .filter(Boolean)
    .map((track) => `minmax(0, ${track})`)
    .join(" ");
}

export function getSectionGridTemplate(section: BuilderTemplateSection): string {
  const columns = getLayoutColumns(section.layout);
  const widths = columns.map((column) =>
    Number(normalizeSpacingValue(section.columnWidths?.[column], "0", 0, 100))
  );

  if (widths.length < 2 || widths.some((width) => width <= 0)) {
    return getLayoutGridTemplate(section.layout);
  }

  return widths.map((width) => `${width}fr`).join(" ");
}

/**
 * Slides the whole row off where the layout put it. A transform rather than a
 * margin on purpose: the rows above and below do not move, so a card band can
 * ride up over the banner above it without leaving a hole underneath. Positive
 * vertical moves the row UP — the same sign convention as the module-level
 * offsets, so an operator learns it once.
 *
 * Returns `{}` at 0/0, which is the value every existing row carries, so an
 * untouched page renders byte-identically and no `transform` is emitted (a
 * transform would otherwise become the containing block for any fixed-position
 * overlay inside the row).
 */
export function getSectionOffsetStyle(section: BuilderTemplateSection): CSSProperties {
  const x = Number.parseInt(normalizeSignedOffsetValue(section.horizontalOffset, "0"), 10);
  const y = Number.parseInt(normalizeSignedOffsetValue(section.verticalOffset, "0"), 10);

  if (!x && !y) return {};

  return {
    transform: `translate(${x}px, ${-y}px)`,
    position: "relative",
    zIndex: 2
  };
}

/**
 * Narrows a contained section to its widthPercent and centers it within the
 * page. Returns {} for full-width sections (which escape the page margins
 * entirely) and for the 100% default, so untouched sections keep full content
 * width.
 */
export function getSectionWidthStyle(section: BuilderTemplateSection): CSSProperties {
  if (section.widthMode === "full-width" || section.widthMode === "boxed") {
    return {};
  }

  const widthPercent = normalizeSpacingValue(section.widthPercent, "100", 25, 100);

  if (widthPercent === "100") {
    return {};
  }

  return {
    maxWidth: `${widthPercent}%`,
    marginLeft: "auto",
    marginRight: "auto"
  };
}

export function getSectionBackgroundStyle(section: BuilderTemplateSection): CSSProperties | undefined {
  return getBuilderBackgroundStyle(section.background);
}

/**
 * The floor was 10 until 2026-08-17, and 10% of a column is not small.
 * The operator's tennis ball sat in a 1120px column, so its smallest
 * reachable size was 112px — and on a full-bleed section it would have been
 * 192px. A decorative graphic had no way to be decorative.
 *
 * Lowering the floor cannot move an existing page: a value below 10 was
 * clamped UP to 10 before, so no module has one stored, and no panel offered
 * one. It only opens room underneath.
 */
export function getModuleWidthPercent(settings: Record<string, string>) {
  const size = Number.parseInt(settings.size ?? "100", 10);
  return Math.min(Math.max(Number.isFinite(size) ? size : 100, 5), 100);
}

export function getModuleWidthStyle(settings: Record<string, string>): CSSProperties {
  return {
    width: `${getModuleWidthPercent(settings)}%`,
    maxWidth: "100%",
    boxSizing: "border-box"
  };
}

export function getModuleWidthShellStyle(settings: Record<string, string>): CSSProperties {
  const widthPercent = getModuleWidthPercent(settings);
  const alignment = getModuleAlignment(settings);

  return {
    ...getModuleWidthStyle(settings),
  ...(widthPercent >= 100
      ? { alignSelf: "stretch" }
      : {
          alignSelf:
            alignment === "center" ? "center" : alignment === "right" ? "flex-end" : "flex-start"
        })
  };
}

/**
 * Width constraint for a text block. The text container is a plain block (not a
 * grid item), so it is narrowed with an explicit width and positioned inside
 * its module via auto margins that follow the module's alignment. Returns
 * undefined at full width so untouched text keeps normal block flow.
 */
export function getTextModuleWidthStyle(settings: Record<string, string>): CSSProperties | undefined {
  const widthPercent = getModuleWidthPercent(settings);

  if (widthPercent >= 100) {
    return undefined;
  }

  const alignment = getModuleAlignment(settings);

  return {
    width: `${widthPercent}%`,
    maxWidth: "100%",
    marginLeft: alignment === "left" ? undefined : "auto",
    marginRight: alignment === "right" ? undefined : "auto"
  };
}

/**
 * Type styling for the Simple Text module (the `plain` text variant).
 *
 * Every property is omitted unless the operator set it, so an untouched
 * Simple Text block keeps inheriting size, colour, and weight from the section
 * it sits in — which is the behaviour the module shipped with, and what makes
 * it sit flush. Setting one is an opt-in override, exactly like the heading's
 * theme-colour field.
 *
 * Deliberately a subset of `getHeadingModuleStyle`'s vocabulary, using the
 * same setting keys, so the two editors read the same way.
 */
export function getPlainTextModuleStyle(settings: Record<string, string>): CSSProperties | undefined {
  const fontSize = Number.parseInt(settings.fontSize ?? "", 10);
  const fontWeight = Number.parseInt(settings.fontWeight ?? "", 10);
  const lineHeight = Number.parseFloat(settings.lineHeight ?? "");
  const letterSpacing = Number.parseFloat(settings.letterSpacing ?? "");
  const color = settings.color || undefined;

  const style: CSSProperties = {
    ...(color ? { color } : {}),
    ...(Number.isFinite(fontSize) && fontSize > 0 ? { fontSize: `${fontSize}px` } : {}),
    ...(Number.isFinite(fontWeight) && fontWeight > 0 ? { fontWeight } : {}),
    ...(Number.isFinite(lineHeight) && lineHeight > 0 ? { lineHeight } : {}),
    // 0 is a real value here — it removes inherited tracking — so this one
    // checks only that the number parsed.
    ...(Number.isFinite(letterSpacing) ? { letterSpacing: `${letterSpacing}px` } : {})
  };

  return Object.keys(style).length > 0 ? style : undefined;
}

const TEXT_BORDER_STYLES = new Set(["none", "solid", "dashed", "dotted"]);

/**
 * Frame + inner spacing for a text block: border, corner radius, the four
 * padding sides, and the offset nudge. One reader shared by the editor
 * canvas, the module thumbnail, and the live site, so the three surfaces
 * cannot drift — same contract as `getImageModuleStyle`.
 *
 * Border and padding land on the same div `getTextModuleWidthStyle` sizes,
 * so the frame wraps the text at its chosen Width rather than spanning the
 * whole column. `box-sizing: border-box` keeps that Width honest once a
 * border or padding exists — otherwise a 50%-wide padded block overflows
 * its column by the padding.
 */
export function getTextModuleFrameStyle(settings: Record<string, string>): CSSProperties {
  const borderWidth = Math.max(Number.parseInt(settings.borderWidth ?? "0", 10) || 0, 0);
  const borderRadius = Math.max(Number.parseInt(settings.borderRadius ?? "0", 10) || 0, 0);
  const borderStyle = TEXT_BORDER_STYLES.has(settings.borderStyle ?? "") ? settings.borderStyle : "solid";
  const hasBorder = borderWidth > 0 && borderStyle !== "none";
  const padding = getModuleInnerSpacingStyle(settings);
  const hasPadding = Object.values(padding).some((value) => value !== "0px");
  const nudgeTransform = getModuleNudgeTransform(settings);

  return {
    /*
     * THE FILL IS PART OF THE FRAME (operator, 2026-08-15: "I want the
     * background color constrained by the boundary").
     *
     * It used to be painted by the module WRAPPER in
     * builder-template-preview.tsx, one box out — which is a different box
     * in three ways: the wrapper spans the whole column while this div is
     * as wide as the Width setting says, the wrapper has square corners
     * while this one has the Radius, and the padding that holds the words
     * off the border is inside here. So a 66%-wide green text block with a
     * 20px radius rendered as a full-width green rectangle with square
     * corners and a rounded border floating inside it.
     *
     * Painting it here puts the fill in the same box as the border, the
     * radius and the padding, which is what "constrained by the boundary"
     * means. The wrapper skips `text` now (same exclusion navigation, table
     * and button already had, and for the same reason).
     */
    ...(getBuilderBackgroundStyle(getModuleBackgroundSettings(settings)) ?? {}),
    ...(hasPadding ? padding : {}),
    ...(hasBorder
      ? { border: `${borderWidth}px ${borderStyle} ${settings.borderColor || "#214c71"}` }
      : {}),
    ...(borderRadius > 0 ? { borderRadius: `${borderRadius}px` } : {}),
    ...(hasBorder || hasPadding ? { boxSizing: "border-box" as const } : {}),
    ...(nudgeTransform ? { transform: nudgeTransform } : {})
  };
}

/**
 * A text block's vertical rhythm: how tall each line is, and how far apart the
 * paragraphs sit. Two different quantities that look like one until the
 * content is a stack of one-line paragraphs — a footer link column — where the
 * line height has nothing to act on and the paragraph gap is the whole of the
 * spacing. The operator hit exactly that on 2026-08-15 and had no control over
 * either one.
 *
 * Both are omitted unless set, so an untouched block keeps inheriting the
 * theme's `--bx-line-base` and the 0.9rem paragraph gap it shipped with.
 * Line height is a plain inherited property, so a `line-height` still written
 * on a `<span>` inside (imported content carries them) out-ranks this — which
 * is why the editor's LH control clears those as it sets the paragraph.
 */
export function getTextModuleRhythmStyle(
  settings: Record<string, string>
): CSSProperties | undefined {
  const style: Record<string, string> = {};

  const lineHeight = Number.parseFloat(settings.lineHeight ?? "");
  if (Number.isFinite(lineHeight) && lineHeight > 0) {
    style.lineHeight = String(lineHeight);
  }

  // 0 is a real value here — paragraphs sitting flush is a legitimate look —
  // so this checks only that the number parsed.
  const paragraphGap = Number.parseFloat(settings.paragraphGap ?? "");
  if (Number.isFinite(paragraphGap) && paragraphGap >= 0) {
    style["--bx-para-gap"] = `${paragraphGap}px`;
  }

  return Object.keys(style).length > 0 ? (style as CSSProperties) : undefined;
}

/** Largest a Max Width the image panel accepts — wider than any content
 *  column, so a larger value could never be the thing holding a picture back. */
export const IMAGE_MAX_WIDTH_PX_LIMIT = 4000;

/**
 * The image module's Max Width in px, or null for none (the default). Site
 * Import sets it on a picture the source page showed smaller than its file
 * (task 86bcebvg9); the operator can type or clear it in the panel.
 */
export function getImageMaxWidthPx(settings: Record<string, string>): number | null {
  const raw = String(settings.maxWidthPx ?? "").trim();
  if (!/^\d+$/.test(raw)) return null;
  const px = Number.parseInt(raw, 10);
  return px >= 1 && px <= IMAGE_MAX_WIDTH_PX_LIMIT ? px : null;
}

export function getImageModuleStyle(settings: Record<string, string>): CSSProperties {
  const borderThickness = Number.parseInt(settings.borderThickness ?? "0", 10);
  const borderRadius = Number.parseInt(settings.borderRadius ?? "18", 10);
  const maxWidthPx = settings.url ? getImageMaxWidthPx(settings) : null;

  return {
    ...getModuleWidthStyle(settings),
    // MAX WIDTH caps the frame in pixels, on top of Width's share of the
    // column. It rides on `width` because `max-width` is already spoken for
    // by the natural-size cap below, and intrinsic keywords cannot sit inside
    // `min()` — a percentage can. The box is the smaller of the two, so a
    // 24px icon set to Width 100% stays 24px in any column.
    ...(maxWidthPx ? { width: `min(${getModuleWidthPercent(settings)}%, ${maxWidthPx}px)` } : {}),
    // A PICTURE NEVER RENDERS BIGGER THAN THE FILE IT CAME FROM (2026-08-17).
    // Width is a share of the column, which says nothing about how many pixels
    // the file actually has: the operator's 400px tennis ball at 25% of a
    // full-bleed section was being blown up to ~480px, which is both larger
    // than he wanted and softer than the file he uploaded. `max-content` on a
    // figure whose image is `width: 100%` resolves to that image's own pixel
    // width, so the frame stops there and the picture stays sharp.
    //
    // Only applied when there IS a picture. An empty module renders a text
    // placeholder instead, and capping THAT at its max-content would shrink
    // the drop target to the width of the words "Choose an image".
    //
    // Checked before shipping rather than reasoned about: 54 images across 12
    // live pages on both tenant sites, none rendering more than 5% above its
    // natural width, so no live page moves. (Nothing in this repo tests CSS —
    // doctrine 5.13 — so the survey IS the evidence.)
    // `max-content` on its own, NOT `min(100%, max-content)` — the tidier
    // looking version is invalid CSS and the browser drops the whole
    // declaration, which is how the first cut of this shipped a cap that
    // computed to `none`. Intrinsic keywords are not allowed inside `min()`.
    // Nothing is lost: `max-width` can only ever shrink a box, so the 100%
    // guard it replaces was already unreachable — `width` here is a
    // percentage of the container and cannot exceed it.
    ...(settings.url ? { maxWidth: "max-content" } : {}),
    // Padding sits INSIDE the frame — between the border and the picture —
    // which is the half of "all margin and padding" the image module never
    // had (operator, 2026-08-11). Margin, the space outside the frame, comes
    // from the shared chrome's H/V Margin pair. `box-sizing: border-box`
    // above keeps Width honest: a padded image narrows, the frame does not.
    ...getModuleInnerSpacingStyle(settings),
    border: `${Math.max(Number.isFinite(borderThickness) ? borderThickness : 0, 0)}px solid ${
      settings.borderColor || "#0f4f8f"
    }`,
    // Shape (task 86bctde2b): Rounded is Radius in px exactly as before;
    // Square, Circle and Custom replace it. Circle also squares the frame.
    ...getImageShapeFrameStyle(settings, Math.max(Number.isFinite(borderRadius) ? borderRadius : 18, 0)),
    // The drop shadow (operator, 2026-08-25). Built by the same pure function
    // the Carousel's pictures use, so one picture and a row of pictures
    // cannot end up with two different shadows from the same six numbers.
    // "" when the box is unticked, and an empty `boxShadow` is no shadow —
    // it does not need to be conditionally spread.
    //
    // On the FIGURE, which is the element carrying the border and the radius,
    // so the shadow follows the frame's rounded corners. `overflow: hidden`
    // below clips the figure's CHILDREN; an element's own box-shadow is drawn
    // outside its border box and is not affected by it.
    boxShadow: getCarouselImageShadow(settings),
    // border-radius describes the OUTER edge, so the hole the image sits in is
    // rounded at (radius - borderThickness). Giving the image the outer radius
    // curves it away from that hole and exposes a crescent of background in
    // each corner. Clipping here rounds the image to the inner curve exactly,
    // and stays correct for any radius/thickness the operator picks later.
    overflow: "hidden"
  };
}

export function getSpeechBubbleContainerWidthPx(settings: Record<string, string>): number {
  const parsed = Number.parseInt(settings.containerWidth ?? settings.width ?? "520", 10);
  return Math.min(Math.max(Number.isFinite(parsed) ? parsed : 520, 200), 900);
}

export type SpeechBubbleLayoutMode = "overlay" | "embedded";

function getSpeechBubbleMaxWidthCss(containerWidth: number, layoutMode: SpeechBubbleLayoutMode): string {
  if (layoutMode === "overlay") {
    return `min(${containerWidth}px, calc(100vw - 48px))`;
  }

  return `min(${containerWidth}px, 100%)`;
}

export function getSpeechBubbleContainerHeightPx(settings: Record<string, string>): number {
  const parsed = Number.parseInt(settings.containerHeight ?? "0", 10);
  return Math.min(Math.max(Number.isFinite(parsed) ? parsed : 0, 0), 800);
}

export function getSpeechBubbleModuleStyle(
  settings: Record<string, string>,
  layoutMode: SpeechBubbleLayoutMode = "embedded"
): CSSProperties {
  const borderRadius = Math.max(0, Number.parseInt(settings.borderRadius ?? "40", 10) || 40);
  const borderThickness = Math.max(0, Number.parseInt(settings.borderThickness ?? "2", 10) || 2);
  const containerWidth = getSpeechBubbleContainerWidthPx(settings);
  const containerHeight = getSpeechBubbleContainerHeightPx(settings);
  const maxWidth = getSpeechBubbleMaxWidthCss(containerWidth, layoutMode);
  const offsetX = Number.parseInt(normalizeSignedOffsetValue(settings.offsetX, "0"), 10);
  const offsetY = Number.parseInt(normalizeSignedOffsetValue(settings.offsetY, "0"), 10);
  const zIndex = Number.parseInt(settings.zIndex ?? "10", 10);
  const resolvedOffsetX = Number.isFinite(offsetX) ? offsetX : 0;
  const resolvedOffsetY = Number.isFinite(offsetY) ? offsetY : 0;
  const resolvedZIndex =
    layoutMode === "overlay"
      ? resolveGameOverlayContentZIndex(settings, Number.isFinite(zIndex) ? zIndex : 10)
      : Number.isFinite(zIndex)
        ? zIndex
        : 10;

  return {
    width: maxWidth,
    maxWidth,
    boxSizing: "border-box",
    "--speech-bubble-container-width": `${containerWidth}px`,
    ...(containerHeight > 0
      ? { "--speech-bubble-container-min-height": `${containerHeight}px` }
      : {}),
    "--speech-bubble-bg": normalizeBuilderHexColor(settings.backgroundColor || "#ffffff"),
    "--speech-bubble-border": normalizeBuilderHexColor(settings.borderColor || "#9ed4ee"),
    "--speech-bubble-border-width": `${borderThickness}px`,
    "--speech-bubble-radius": `${borderRadius}px`,
    "--speech-bubble-text": normalizeBuilderHexColor(settings.textColor || "#18324a"),
    color: normalizeBuilderHexColor(settings.textColor || "#18324a"),
    position: "relative",
    zIndex: resolvedZIndex,
    transform:
      resolvedOffsetX !== 0 || resolvedOffsetY !== 0
        ? `translate(${resolvedOffsetX}px, ${-resolvedOffsetY}px)`
        : undefined
  } as CSSProperties;
}

export function getSpeechBubbleBodyStyle(settings: Record<string, string>): CSSProperties {
  const containerHeight = getSpeechBubbleContainerHeightPx(settings);
  const borderThickness = Math.max(0, Number.parseInt(settings.borderThickness ?? "2", 10) || 2);

  return {
    width: "100%",
    boxSizing: "border-box",
    "--speech-bubble-bg": normalizeBuilderHexColor(settings.backgroundColor || "#ffffff"),
    "--speech-bubble-border": normalizeBuilderHexColor(settings.borderColor || "#9ed4ee"),
    "--speech-bubble-border-width": `${borderThickness}px`,
    ...(containerHeight > 0 ? { minHeight: `${containerHeight}px` } : {})
  } as CSSProperties;
}

export function getFloatingImageModuleStyle(settings: Record<string, string>): CSSProperties {
  const size = Number.parseInt(settings.size ?? "15", 10);

  return {
    ...getImageModuleStyle({ ...settings, size: String(Math.min(Math.max(Number.isFinite(size) ? size : 15, 10), 100)) }),
    width: "100%"
  };
}

export function getImagePositionMode(settings: Record<string, string>): "inline" | "overlay" {
  return settings.positionMode === "overlay" ? "overlay" : "inline";
}

export function isFloatingImageModule(module: Pick<BuilderTemplateModule, "type" | "settings">) {
  return module.type === "floating-image";
}

/** Legacy overlay images are migrated to `floating-image` on normalize. */
export function isOverlayImageModule(module: Pick<BuilderTemplateModule, "type" | "settings">) {
  return (
    isFloatingImageModule(module) ||
    (module.type === "image" &&
      module.settings.variant !== "video" &&
      getImagePositionMode(module.settings) === "overlay")
  );
}

export function columnHasOnlyOverlayImageModules(modules: BuilderTemplateModule[]) {
  return modules.length > 0 && modules.every(isOverlayImageModule);
}

/** Button-trigger floating images anchor to their row below the nav, not the full page. */
export function isSectionScopedOverlayDecor(module: Pick<BuilderTemplateModule, "type" | "settings">) {
  return isFloatingImageModule(module) && getModuleTrigger(module.settings) === "button";
}

export function columnHasOnlySectionScopedOverlayModules(modules: BuilderTemplateModule[]) {
  return modules.length > 0 && modules.every(isSectionScopedOverlayDecor);
}

export function sectionHasOnlySectionScopedOverlayModules(section: BuilderTemplateSection) {
  return section.modules.length > 0 && section.modules.every(isSectionScopedOverlayDecor);
}

/** Stack decorative floating rows above poll pods and other main sections (builder Z-Index applies here). */
export function resolveSectionScopedOverlaySectionZIndex(section: BuilderTemplateSection): number {
  return section.modules.reduce((max, module) => {
    if (!isSectionScopedOverlayDecor(module)) {
      return max;
    }

    return Math.max(max, resolveGameOverlayContentZIndex(module.settings, PLAYER_GAME_FLOATING_IMAGE_LAYER_Z_INDEX));
  }, PLAYER_GAME_FLOATING_IMAGE_LAYER_Z_INDEX);
}

/** Game / page-load floating images paint a full-page overlay layer above main content. */
export function sectionHasOnlyPageOverlayImageModules(section: BuilderTemplateSection) {
  return (
    section.modules.length > 0 &&
    section.modules.every((module) => isOverlayImageModule(module) && !isSectionScopedOverlayDecor(module))
  );
}

export function sectionHasOnlyOverlayImageModules(section: BuilderTemplateSection) {
  return sectionHasOnlyPageOverlayImageModules(section);
}

export const columnHasOnlyFloatingImageModules = columnHasOnlyOverlayImageModules;
export const sectionHasOnlyFloatingImageModules = sectionHasOnlyOverlayImageModules;

export function cloneBuilderLayoutSections(sections: BuilderTemplateSection[]): BuilderTemplateSection[] {
  return sections.map((section) => ({
    ...section,
    id: crypto.randomUUID(),
    modules: section.modules.map((module) => ({
      ...module,
      id: crypto.randomUUID(),
      settings: { ...module.settings }
    }))
  }));
}

export function buildUniquePageSlug(baseSlug: string, existingSlugs: Iterable<string>): string {
  const slugs = new Set(existingSlugs);
  const normalized = baseSlug.replace(/^-+|-+$/g, "") || "page";
  let candidate = `${normalized}-copy`;
  let counter = 2;

  while (slugs.has(candidate)) {
    candidate = `${normalized}-copy-${counter}`;
    counter += 1;
  }

  return candidate;
}

export function buildClonedPageCreatePayload(source: BuilderPageRecord, existingPages: BuilderPageRecord[]) {
  return {
    name: `${source.name.trim() || "Untitled page"} Copy`,
    slug: buildUniquePageSlug(source.slug, existingPages.map((page) => page.slug)),
    templateId: source.templateId,
    templateKind: "modular" as const,
    themeId: source.themeId ?? undefined,
    pageBackground: { ...source.pageBackground },
    theme: source.theme ? JSON.parse(JSON.stringify(source.theme)) : undefined,
    layoutSections: cloneBuilderLayoutSections(source.layoutSections),
    // Page-level switches (Back to top, SC-864) are part of the page, so the
    // copy keeps them; leaving them out turned them off on every clone.
    ...(source.pageOptions ? { pageOptions: { ...source.pageOptions } } : {})
  };
}

/** Overlay images are painted out-of-flow; collapse their row/column layout box. */
export function getOverlayFlowCollapsedSectionStyle(collapsed: boolean): CSSProperties {
  return collapsed
    ? {
        marginTop: 0,
        marginBottom: 0,
        paddingTop: 0,
        paddingBottom: 0,
        minHeight: 0,
        overflow: "visible"
      }
    : {};
}

export function getOverlayFlowCollapsedColumnStyle(collapsed: boolean): CSSProperties {
  return collapsed
    ? {
        padding: 0,
        minHeight: 0,
        overflow: "visible",
        borderWidth: 0
      }
    : {};
}

export function getOverlayFlowCollapsedModuleStyle(collapsed: boolean): CSSProperties {
  return collapsed
    ? {
        position: "absolute",
        inset: 0,
        width: "100%",
        minHeight: 0,
        marginTop: 0,
        marginBottom: 0,
        padding: 0,
        overflow: "visible"
      }
    : {};
}

/** Zero-height in-flow row; image shell is positioned inside this slot (below nav when the row follows navigation). */
export function getSectionScopedOverlayColumnStyle(collapsed: boolean): CSSProperties {
  return collapsed
    ? {
        position: "relative",
        padding: 0,
        minHeight: 0,
        overflow: "visible",
        borderWidth: 0
      }
    : {};
}

export function getSectionScopedOverlayModuleStyle(collapsed: boolean): CSSProperties {
  return collapsed
    ? {
        position: "relative",
        height: 0,
        width: "100%",
        minHeight: 0,
        marginTop: 0,
        marginBottom: 0,
        padding: 0,
        overflow: "visible",
        zIndex: 40
      }
    : {};
}

export function getImageOverlayStyle(settings: Record<string, string>): CSSProperties {
  const x = Number.parseInt(settings.offsetX ?? "0", 10);
  const y = Number.parseInt(settings.offsetY ?? "0", 10);
  const zIndex = Number.parseInt(settings.zIndex ?? "20", 10);
  const size = Number.parseInt(settings.size ?? "100", 10);
  const offsetX = Number.isFinite(x) ? x : 0;
  const offsetY = Number.isFinite(y) ? y : 0;
  const anchor = settings.overlayAnchor ?? "center";
  const width = `${Math.min(Math.max(Number.isFinite(size) ? size : 100, 10), 100)}%`;
  /** Match speech bubble: positive Y moves up, negative Y moves down. */
  const offsetTransform = `translate(${offsetX}px, ${-offsetY}px)`;

  const style: CSSProperties = {
    position: "absolute",
    zIndex: Number.isFinite(zIndex) ? zIndex : 20,
    width
  };

  if (anchor === "top-left") {
    style.left = "0";
    style.top = "0";
    style.transform = offsetTransform;
    return style;
  }

  if (anchor === "top-center") {
    style.left = "50%";
    style.top = "0";
    style.transform = `translateX(-50%) ${offsetTransform}`;
    return style;
  }

  if (anchor === "top-right") {
    style.right = "0";
    style.top = "0";
    style.transform = offsetTransform;
    return style;
  }

  if (anchor === "center-left") {
    style.left = "0";
    style.top = "50%";
    style.transform = `translateY(-50%) ${offsetTransform}`;
    return style;
  }

  if (anchor === "center-right") {
    style.right = "0";
    style.top = "50%";
    style.transform = `translateY(-50%) ${offsetTransform}`;
    return style;
  }

  if (anchor === "bottom-left") {
    style.left = "0";
    style.bottom = "0";
    style.transform = offsetTransform;
    return style;
  }

  if (anchor === "bottom-center") {
    style.left = "50%";
    style.bottom = "0";
    style.transform = `translateX(-50%) ${offsetTransform}`;
    return style;
  }

  if (anchor === "bottom-right") {
    style.right = "0";
    style.bottom = "0";
    style.transform = offsetTransform;
    return style;
  }

  style.left = "50%";
  style.top = "50%";
  style.transform = `translate(-50%, -50%) ${offsetTransform}`;
  return style;
}

export function getModuleNudgeTransform(settings: Record<string, string>) {
  const horizontal = Number.parseInt(normalizeSignedOffsetValue(settings.horizontalOffset, "0"), 10);
  const vertical = Number.parseInt(normalizeSignedOffsetValue(settings.verticalOffset, "0"), 10);
  const offsetX = Number.isFinite(horizontal) ? horizontal : 0;
  const offsetY = Number.isFinite(vertical) ? vertical : 0;

  if (offsetX === 0 && offsetY === 0) {
    return null;
  }

  return `translate(${offsetX}px, ${-offsetY}px)`;
}

/**
 * The Z-Index setting, for the module WRAPPER (task 86bcgc7xq, operator
 * 2026-10-10: "I am trying to use vertical offset to place the headline
 * above the image. But it appears that the image is overwriting the
 * headline").
 *
 * The nudge above moves a module over its neighbours but says nothing about
 * which one paints on top, so two overlapping modules stack in page order —
 * the later one wins, whatever the operator meant. This lands on the
 * `.builder-preview-module` wrapper, which is the box that is a sibling of
 * the other modules in the column, so the number orders the whole module
 * against them. An unset or 0 value emits nothing at all: page order, which
 * is exactly what every page rendered before the setting existed.
 *
 * A floating image, confetti and the other overlay decor keep their own
 * `zIndex` on their own shells; the preview skips this helper for those.
 *
 * ONLY the module types that offer this setting may reach it. Galaxy and
 * TractorNav store a `zIndex` too, defaulting to -9999, and it means where
 * their CANVAS sits, not where the module does. Fed through here it clamped
 * to -999 on the wrapper and sent every In Place galaxy behind its own
 * column, where no click or drag could reach it (task 86bcgef6g).
 */
export const MODULE_STACK_TYPES: ReadonlySet<string> = new Set(["heading", "image", "carousel", "navigation"]);

/** `getModuleStackStyle` for a module, or nothing when its type does not offer Z-Index. */
export function getModuleStackStyleFor(type: string, settings: Record<string, string>): CSSProperties {
  return MODULE_STACK_TYPES.has(type) ? getModuleStackStyle(settings) : {};
}

export function getModuleStackStyle(settings: Record<string, string>): CSSProperties {
  const zIndex = Number.parseInt(normalizeModuleZIndexValue(settings.zIndex), 10);
  if (!Number.isFinite(zIndex) || zIndex === 0) {
    return {};
  }
  return { position: "relative", zIndex };
}

export function getFloatingImageModuleShellStyle(
  settings: Record<string, string>,
  options?: { sectionScopedDecor?: boolean }
): CSSProperties {
  const base = getImageModuleShellStyle({ ...settings, positionMode: "overlay" });

  if (!options?.sectionScopedDecor) {
    return base;
  }

  return {
    ...base,
    zIndex: resolveGameOverlayContentZIndex(settings, PLAYER_GAME_FLOATING_IMAGE_LAYER_Z_INDEX)
  };
}

/** Shell styles when rendered inside `PlayerGameFloatingImageHost` (above the white backdrop). */
export function getGameOverlayFloatingImageShellStyle(settings: Record<string, string>): CSSProperties {
  return {
    ...getImageOverlayStyle(settings),
    zIndex: resolveGameOverlayContentZIndex(settings)
  };
}

export function getImageModuleShellStyle(settings: Record<string, string>): CSSProperties {
  const positionMode = getImagePositionMode(settings);
  const baseStyle = positionMode === "overlay" ? getImageOverlayStyle(settings) : undefined;
  const nudgeTransform = getModuleNudgeTransform(settings);

  if (!nudgeTransform) {
    return baseStyle ?? {};
  }

  if (baseStyle?.transform) {
    return {
      ...baseStyle,
      transform: `${String(baseStyle.transform)} ${nudgeTransform}`
    };
  }

  return {
    ...(baseStyle ?? {}),
    position: baseStyle?.position ?? "relative",
    transform: nudgeTransform
  };
}

export function getModuleBackgroundSettings(settings: Record<string, string>): BackgroundSettings {
  return {
    mode: normalizeBackgroundMode(settings.backgroundMode),
    color: settings.backgroundColor || "#ffffff",
    color2: settings.backgroundColor2 || "#eaf4ff",
    imageUrl: resolvePublicBuilderAssetUrl(settings.backgroundImageUrl),
    styleKey: settings.backgroundStyleKey === "blue-yellow-circles" ? "blue-yellow-circles" : ""
  };
}

export function getPollCategoryListPanelStyle(settings: Record<string, string>): CSSProperties {
  const panelBackground = getModuleBackgroundSettings(settings);

  if (panelBackground.mode === "none") {
    return {
      background: "transparent",
      backgroundColor: "transparent",
      backgroundImage: "none",
      boxShadow: "none",
      border: "none",
      borderRadius: undefined
    };
  }

  return {
    ...(getBuilderBackgroundStyle(panelBackground) ?? {}),
    borderRadius: "12px",
    border: `1px solid ${normalizeBuilderHexColor(settings.panelBorderColor, "#c6e8f5")}`
  };
}

export function isPollCategoryListPanelTransparent(settings: Record<string, string>): boolean {
  return getModuleBackgroundSettings(settings).mode === "none";
}

export function getButtonBackgroundSettings(settings: Record<string, string>): BackgroundSettings {
  const mode = settings.buttonBackgroundMode as BackgroundSettings["mode"] | undefined;

  if (mode) {
    return {
      mode,
      color: settings.buttonBackgroundColor || settings.buttonColor || "#214c71",
      color2: settings.buttonBackgroundColor2 || "#eaf4ff",
      imageUrl: resolvePublicBuilderAssetUrl(settings.buttonBackgroundImageUrl),
      styleKey: settings.buttonBackgroundStyleKey === "blue-yellow-circles" ? "blue-yellow-circles" : "",
      // Absent reads 100: a button saved before this key existed painted a
      // solid fill, and must keep doing so.
      opacity: clampBuilderOpacity(settings.buttonBackgroundOpacity)
    };
  }

  return {
    mode: "color",
    color: settings.buttonColor || "#214c71",
    color2: "#eaf4ff",
    imageUrl: "",
    styleKey: "",
    opacity: 100
  };
}

export function getModuleDropShadowStyle(settings: Record<string, string>): string {
  const shadowX = Number.parseInt(settings.dropShadowX ?? "3", 10);
  const shadowY = Number.parseInt(settings.dropShadowY ?? "3", 10);
  const shadowBlur = Number.parseInt(settings.dropShadowBlur ?? "2", 10);
  const shadowColor = settings.dropShadowColor || "rgba(0, 0, 0, 0.55)";
  const dropShadowEnabled = settings.dropShadow === "true" || settings.dropShadow === "on";

  if (!dropShadowEnabled) {
    return "none";
  }

  return `${Number.isFinite(shadowX) ? shadowX : 3}px ${Number.isFinite(shadowY) ? shadowY : 3}px ${Number.isFinite(shadowBlur) ? shadowBlur : 2}px ${shadowColor}`;
}

export function applyButtonBackgroundSettings(
  settings: Record<string, string>,
  background: BackgroundSettings
): Record<string, string> {
  return {
    ...settings,
    buttonBackgroundMode: background.mode,
    buttonBackgroundColor: background.color,
    buttonBackgroundColor2: background.color2,
    buttonBackgroundImageUrl: background.imageUrl,
    buttonBackgroundStyleKey: background.styleKey,
    // The picker has always offered an Opacity slider; until 2026-10-09 the
    // button had no key to keep it in, so the slider moved and snapped back
    // (task 86bcg65zu). Colour and gradient fills bake it into rgba.
    buttonBackgroundOpacity: String(clampBuilderOpacity(background.opacity)),
    ...(background.mode === "color" ? { buttonColor: background.color } : {})
  };
}

/**
 * @param options.followThemePalette Let unset colours fall through to the
 *   theme's button role via `var(--lp-button-*)`. OFF by default because this
 *   same style object is inlined into marketing email HTML
 *   (builder-email-render.ts), and email clients do not resolve CSS custom
 *   properties — a var() there is a button with no colour at all. Web callers
 *   opt in; a colour the operator actually picked always wins either way.
 */
export function getButtonModuleStyle(
  settings: Record<string, string>,
  options: { followThemePalette?: boolean } = {}
): CSSProperties {
  const themed = options.followThemePalette === true;
  const roleOr = (role: string, fallback: string) => (themed ? `var(${role}, ${fallback})` : fallback);

  const fontSize = Number.parseInt(settings.fontSize ?? "", 10);
  const textColor = settings.textColor || roleOr("--lp-button-text", "#ffffff");
  const textShadow = getModuleDropShadowStyle(settings);
  const glow = getButtonGlowShadow(settings);
  const borderStyle = settings.borderStyle === "none" || settings.borderStyle === "dashed" || settings.borderStyle === "dotted"
    ? settings.borderStyle
    : "solid";
  const borderWidth = Number.parseInt(settings.borderWidth ?? "2", 10);
  const borderRadius = Number.parseInt(settings.borderRadius ?? "0", 10);
  const hasChosenRadius = String(settings.borderRadius ?? "").trim() !== "";
  const resolvedBorderWidth = borderStyle === "none" ? 0 : Math.max(Number.isFinite(borderWidth) ? borderWidth : 2, 0);
  const resolvedBorderColor = borderStyle === "none" || settings.borderColor === "transparent"
    ? "transparent"
    : settings.borderColor
      // An outline theme publishes --lp-button-border while its fill is
      // transparent, so the border cannot just borrow the fill's colour.
      || (themed ? "var(--lp-button-border, var(--lp-button-bg, #214c71))" : "#214c71");

  // The fill normally arrives as a background object, which would paint a
  // concrete hex and leave --btn-bg unread. When the operator picked nothing
  // and we are following the theme, hand the fill to --btn-bg instead so the
  // role can reach it — the CSS fallback is the same #214c71 either way.
  const hasChosenFill = Boolean(settings.buttonBackgroundMode || settings.buttonColor);
  const buttonBackground = getButtonBackgroundSettings(settings);
  const buttonFillStyle = themed && !hasChosenFill
    ? undefined
    : getBuilderBackgroundStyle(buttonBackground);

  return {
    ...buttonFillStyle,
    ...(!buttonFillStyle ? { "--btn-bg": settings.buttonColor || roleOr("--lp-button-bg", "#214c71") } : {}),
    "--btn-bg-hover": settings.buttonHoverColor
      || (themed ? "var(--lp-button-hover, var(--lp-button-bg, #0f4f8f))" : "#0f4f8f"),
    "--btn-color": textColor,
    "--btn-color-hover": settings.textHoverColor
      || (themed ? "var(--lp-button-hover-text, var(--lp-button-text, #ffffff))" : "#ffffff"),
    "--btn-text-shadow": textShadow,
    "--btn-border": resolvedBorderColor,
    color: textColor,
    textShadow,
    // The glow round the pill (task 86bctde3a) — a zero-offset box-shadow,
    // so it paints outside the box and follows the corners. Absent when off,
    // so no existing button gains a box-shadow declaration.
    ...(glow ? { boxShadow: glow } : {}),
    // Four sides (W7). `paddingY`/`paddingX` are the pre-2026-08-11 pair and
    // are still read here so a page that has not been re-saved keeps its
    // button shape exactly.
    padding: [
      settings.paddingTop ?? settings.paddingY ?? "12",
      settings.paddingRight ?? settings.paddingX ?? "24",
      settings.paddingBottom ?? settings.paddingY ?? "12",
      settings.paddingLeft ?? settings.paddingX ?? "24"
    ]
      .map((side) => `${normalizeSpacingValue(side, "0", 0, 50)}px`)
      .join(" "),
    borderStyle,
    borderColor: resolvedBorderColor,
    borderWidth: `${resolvedBorderWidth}px`,
    // A radius the operator set wins; otherwise a themed button takes the
    // theme's button corners (none set = square, as it always was).
    borderRadius: themed && !hasChosenRadius
      ? "var(--lp-button-radius, 0px)"
      : `${Math.max(Number.isFinite(borderRadius) ? borderRadius : 0, 0)}px`,
    ...(Number.isFinite(fontSize) && fontSize >= 10 ? { fontSize: `${fontSize}px` } : {}),
    fontWeight: settings.bold === "false" ? 500 : 700,
    fontStyle: settings.italic === "true" ? "italic" : "normal",
    textDecoration: settings.underline === "true" ? "underline" : "none",
    textDecorationColor: settings.underline === "true" ? textColor : undefined
  } as CSSProperties;
}

export const HEADING_VARIANT_PRESETS = {
  eyebrow: { variant: "eyebrow", level: "h6", fontSize: "14" },
  section: { variant: "section", level: "h2", fontSize: "32" },
  hero: { variant: "hero", level: "h1", fontSize: "56" },
  default: { variant: "default", level: "h2", fontSize: "32" }
} as const;

export type HeadingVariantPresetKey = keyof typeof HEADING_VARIANT_PRESETS;

/**
 * Curated Google Fonts subset offered for heading-style modules. Keep this list
 * in sync with BUILDER_GOOGLE_FONTS_HREF (the stylesheet that actually loads the
 * families) and with the <link> tags in src/layout.html / public/builder-preview.html.
 */
export const BUILDER_HEADING_FONTS = [
  { key: "", label: "Default (theme)", stack: "" },
  { key: "inter", label: "Inter", stack: "'Inter', system-ui, sans-serif" },
  { key: "poppins", label: "Poppins", stack: "'Poppins', system-ui, sans-serif" },
  { key: "montserrat", label: "Montserrat", stack: "'Montserrat', system-ui, sans-serif" },
  { key: "oswald", label: "Oswald", stack: "'Oswald', 'Arial Narrow', sans-serif" },
  { key: "archivo", label: "Archivo", stack: "'Archivo', system-ui, sans-serif" },
  { key: "space-grotesk", label: "Space Grotesk", stack: "'Space Grotesk', system-ui, sans-serif" },
  { key: "bebas", label: "Bebas Neue", stack: "'Bebas Neue', Impact, sans-serif" },
  { key: "playfair", label: "Playfair Display", stack: "'Playfair Display', Georgia, serif" },
  { key: "merriweather", label: "Merriweather", stack: "'Merriweather', Georgia, serif" },
  { key: "lora", label: "Lora", stack: "'Lora', Georgia, serif" }
] as const;

export const BUILDER_GOOGLE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?" +
  [
    "family=Inter:wght@400;500;600;700;800;900",
    "family=Poppins:wght@400;500;600;700;800",
    "family=Montserrat:wght@400;500;600;700;800;900",
    "family=Oswald:wght@400;500;600;700",
    "family=Archivo:wght@400;500;600;700;800;900",
    "family=Space+Grotesk:wght@400;500;600;700",
    "family=Bebas+Neue",
    "family=Playfair+Display:wght@400;500;600;700;800;900",
    "family=Merriweather:wght@400;700;900",
    "family=Lora:wght@400;500;600;700"
  ].join("&") +
  "&display=swap";

export function getHeadingFontStack(fontFamily: string | undefined): string | undefined {
  if (!fontFamily) {
    return undefined;
  }
  return (
    BUILDER_HEADING_FONTS.find((font) => font.key === fontFamily)?.stack ||
    googleFontStack(fontFamily) ||
    libraryFontStack(fontFamily) ||
    undefined
  );
}

/**
 * Emit a theme's GLOBAL typography tokens as CSS custom properties for the
 * preview content root (.builder-preview-shell). Only tokens the user has set
 * are emitted, so an absent/default theme yields an empty object and content
 * keeps its pre-theme baseline (the fallbacks baked into _builder-theme.css).
 *
 * Covers font roles, semantic colors, and the modular type scale. H1–H6 sizes
 * derive from baseSize × ratio^(6 − level), so H6 == baseSize and H1 is largest.
 * Per-element overrides (theme.typography.elements) are applied by a later slice.
 */
export function getThemeRootVars(theme: BuilderTheme | undefined): CSSProperties {
  const vars: Record<string, string> = {};
  if (!theme) {
    return vars as CSSProperties;
  }
  const { fonts, scale, colors } = theme.typography;

  const headingStack = getHeadingFontStack(fonts.heading);
  if (headingStack) vars["--bx-font-heading"] = headingStack;
  const bodyStack = getHeadingFontStack(fonts.body);
  if (bodyStack) vars["--bx-font-body"] = bodyStack;
  const monoStack = getHeadingFontStack(fonts.mono);
  if (monoStack) vars["--bx-font-mono"] = monoStack;

  if (colors.text) vars["--bx-text"] = colors.text;
  if (colors.heading) vars["--bx-heading"] = colors.heading;
  if (colors.muted) vars["--bx-muted"] = colors.muted;
  if (colors.link) vars["--bx-link"] = colors.link;
  if (colors.linkHover) vars["--bx-link-hover"] = colors.linkHover;
  if (colors.selection) vars["--bx-selection"] = colors.selection;

  if (scale.baseSize) vars["--bx-size-base"] = `${scale.baseSize}px`;
  if (scale.baseLineHeight) vars["--bx-line-base"] = String(scale.baseLineHeight);
  if (scale.baseSize && scale.ratio) {
    for (let level = 1; level <= 6; level += 1) {
      const size = scale.baseSize * scale.ratio ** (6 - level);
      vars[`--bx-size-h${level}`] = `${Math.round(size * 100) / 100}px`;
    }
  }
  // Per-heading explicit overrides take precedence over the modular scale above.
  for (let level = 1; level <= 6; level += 1) {
    const explicit = (scale as Record<string, number | undefined>)[`h${level}`];
    if (explicit) vars[`--bx-size-h${level}`] = `${explicit}px`;
    const lh = (scale as Record<string, number | undefined>)[`h${level}Lh`];
    if (lh) vars[`--bx-line-h${level}`] = String(lh);
    const fw = (scale as Record<string, number | undefined>)[`h${level}Fw`];
    if (fw) vars[`--bx-weight-h${level}`] = String(fw);
    const mt = (scale as Record<string, number | undefined>)[`h${level}Mt`];
    if (mt) vars[`--bx-margin-top-h${level}`] = `${mt}px`;
    const mb = (scale as Record<string, number | undefined>)[`h${level}Mb`];
    if (mb) vars[`--bx-margin-bottom-h${level}`] = `${mb}px`;
  }

  if (colors.linkUnderline === true) vars["--bx-link-decoration"] = "underline";
  else if (colors.linkUnderline === false) vars["--bx-link-decoration"] = "none";
  if (colors.linkHoverUnderline === true) vars["--bx-link-hover-decoration"] = "underline";
  else if (colors.linkHoverUnderline === false) vars["--bx-link-hover-decoration"] = "none";

  return vars as CSSProperties;
}

export type CrmThemePalette = {
  primaryColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  accentColor?: string;
};

/** Saved theme record style + palette fields applied to the live page shell. */
export type BuilderThemeStyles = {
  primaryColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  accentColor?: string;
  borderThickness?: number;
  borderRadius?: number;
  containerBlur?: number;
  contrastLevel?: number;
  topMargin?: number;
  bottomMargin?: number;
  sideMargins?: number;
  /** Site-wide reading width in px; 0 = off (rows run full bleed). */
  contentWidth?: number;
  /** Role palette (surface/band/inverse/header/button pairs). */
  palette?: BuilderThemePalette | null;
  /** Design treatments (hero overlay, card overlap, inverse footer). */
  treatments?: BuilderThemeTreatments | null;
  /** The image the site's top band wears. */
  heroBanner?: BuilderThemeHeroBanner | null;
};

function safeThemeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function accentBorderColor(accent: string): string {
  const hex = accent.replace(/^#/, "").trim();
  if (hex.length !== 6) return "rgba(15, 79, 143, 0.24)";
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return "rgba(15, 79, 143, 0.24)";
  }
  return `rgba(${r}, ${g}, ${b}, 0.24)`;
}

type ThemePageLayoutMargins = {
  topMargin?: number;
  bottomMargin?: number;
  sideMargins?: number;
  contentWidth?: number;
};

function readThemeMarginColumn(
  theme: Record<string, unknown>,
  camel: "topMargin" | "bottomMargin" | "sideMargins" | "contentWidth",
  snake: string
): number | undefined {
  if (theme[snake] !== undefined && theme[snake] !== null) {
    return safeThemeNumber(theme[snake], 0);
  }
  if (theme[camel] !== undefined && theme[camel] !== null) {
    return safeThemeNumber(theme[camel], 0);
  }
  return undefined;
}

function readThemePageLayoutMargins(theme: Record<string, unknown>): ThemePageLayoutMargins | null {
  const typography = theme.typography;
  if (!typography || typeof typography !== "object" || Array.isArray(typography)) return null;
  const pageLayout = (typography as Record<string, unknown>).pageLayout;
  if (!pageLayout || typeof pageLayout !== "object" || Array.isArray(pageLayout)) return null;
  return pageLayout as ThemePageLayoutMargins;
}

/** Prefer dedicated columns; fall back to typography.pageLayout when columns are 0/missing. */
export function resolveThemeMarginValue(
  columnMargin: number | undefined,
  typographyMargin: number | undefined
): number {
  const col = columnMargin === undefined ? -1 : safeThemeNumber(columnMargin, -1);
  const typo = typographyMargin === undefined ? -1 : safeThemeNumber(typographyMargin, -1);
  if (col > 0) return col;
  if (typo > 0) return typo;
  if (col >= 0) return col;
  return typo >= 0 ? typo : 0;
}

export function buildBuilderThemeStyles(
  theme: BuilderThemeStyles | Record<string, unknown> | null | undefined
): BuilderThemeStyles | undefined {
  if (!theme || typeof theme !== "object") return undefined;
  const row = theme as Record<string, unknown>;
  const pageLayout = readThemePageLayoutMargins(row);
  return {
    primaryColor: String(row.primaryColor ?? row.primary_color ?? "").trim(),
    secondaryColor: String(row.secondaryColor ?? row.secondary_color ?? "").trim(),
    backgroundColor: String(row.backgroundColor ?? row.background_color ?? "").trim(),
    accentColor: String(row.accentColor ?? row.accent_color ?? "").trim(),
    borderThickness: safeThemeNumber(row.borderThickness ?? row.border_thickness, 1),
    borderRadius: safeThemeNumber(row.borderRadius ?? row.border_radius, 12),
    containerBlur: safeThemeNumber(row.containerBlur ?? row.container_blur, 0),
    contrastLevel: safeThemeNumber(row.contrastLevel ?? row.contrast_level, 0),
    topMargin: resolveThemeMarginValue(
      readThemeMarginColumn(row, "topMargin", "top_margin"),
      pageLayout?.topMargin
    ),
    bottomMargin: resolveThemeMarginValue(
      readThemeMarginColumn(row, "bottomMargin", "bottom_margin"),
      pageLayout?.bottomMargin
    ),
    sideMargins: resolveThemeMarginValue(
      readThemeMarginColumn(row, "sideMargins", "side_margins"),
      pageLayout?.sideMargins
    ),
    // No DB column for this one — it lives in the typography JSON, so the
    // column read is the forward-compatible half and pageLayout is the
    // one that actually carries a value today.
    contentWidth: resolveThemeMarginValue(
      readThemeMarginColumn(row, "contentWidth", "content_width"),
      pageLayout?.contentWidth
    ),
    palette:
      normalizeThemePalette(row.palette)
      || normalizeThemePalette((row.typography as Record<string, unknown> | undefined)?.palette),
    treatments:
      normalizeThemeTreatments(row.treatments)
      || normalizeThemeTreatments((row.typography as Record<string, unknown> | undefined)?.treatments),
    heroBanner:
      normalizeThemeHeroBanner(row.heroBanner)
      || normalizeThemeHeroBanner((row.typography as Record<string, unknown> | undefined)?.heroBanner),
  };
}

export type ThemeShellBackgroundSource = {
  /** Theme Styles → Page Background (distinct from page-level pageBackground). */
  stylesPageBackground?: BackgroundSettings | Record<string, unknown> | null;
  /** @deprecated Use stylesPageBackground on theme records. */
  pageBackground?: BackgroundSettings | Record<string, unknown> | null;
  backgroundColor?: string;
} | null | undefined;

/** Read theme Styles → Page Background from a theme or themeShell payload. */
export function readThemeStylesPageBackground(
  theme: ThemeShellBackgroundSource
): BackgroundSettings | null {
  if (!theme || typeof theme !== "object") return null;
  const raw = theme.stylesPageBackground ?? theme.pageBackground;
  return promoteThemeStylesPageBackground(raw);
}

/** Normalize a theme record before shell resolution. */
export function coerceThemeShellBackgroundSource(
  theme: ThemeShellBackgroundSource
): ThemeShellBackgroundSource {
  if (!theme || typeof theme !== "object") return theme;
  const styles = readThemeStylesPageBackground(theme);
  if (!styles) return theme;
  return { ...theme, stylesPageBackground: styles, pageBackground: styles };
}

/**
 * Theme shell background: Styles → Page Background, then palette Background,
 * then the default palette background color.
 */
export function resolveThemePageBackground(theme: ThemeShellBackgroundSource): BackgroundSettings {
  const coerced = coerceThemeShellBackgroundSource(theme);
  const saved = readThemeStylesPageBackground(coerced);
  if (saved && saved.mode !== "none") {
    return saved;
  }
  const paletteColor = String(coerced?.backgroundColor ?? "").trim();
  if (paletteColor) {
    return shellBackgroundFromColor(paletteColor);
  }
  return shellBackgroundFromColor(DEFAULT_THEME_PALETTE_BACKGROUND);
}

/** Default palette Background when no theme palette value is saved. */
export const DEFAULT_THEME_PALETTE_BACKGROUND = "#f5fbff";

function shellBackgroundFromColor(color: string): BackgroundSettings {
  return {
    ...createDefaultBackgroundSettings(),
    mode: "color",
    color: normalizeBuilderHexColor(color, DEFAULT_THEME_PALETTE_BACKGROUND),
  };
}

/** Page background wins when set; otherwise theme Styles → Page Background → palette → default. */
export function resolveShellPageBackground(
  pageBackground: BackgroundSettings | undefined,
  theme: ThemeShellBackgroundSource
): BackgroundSettings {
  const page = finalizeBackgroundSettings(pageBackground);
  if (page.mode !== "none") {
    return page;
  }
  return resolveThemePageBackground(theme);
}

/** Color seed for page-level background pickers: Styles page background, then palette Background. */
export function getThemeShellBackgroundSeedColor(theme: ThemeShellBackgroundSource): string {
  const styles = readThemeStylesPageBackground(theme);
  if (styles && (styles.mode === "color" || styles.mode === "gradient")) {
    const color = String(styles.color || "").trim();
    if (color) return color;
  }
  return String(theme?.backgroundColor ?? "").trim();
}

/**
 * What the theme's own Styles → Page Background picker should show while no
 * page background has been saved yet.
 *
 * Without this the picker opens on the settings default — plain white — even
 * though the palette Background right above it is what the page is actually
 * wearing. Touching anything in the picker (the opacity slider alone is
 * enough) then commits that white as a real page background, which outranks
 * the palette colour on every page using the theme: the operator sets a
 * colour, sees white, and only the opacity appears to work.
 */
export function seedThemeStylesPageBackground(
  background: BackgroundSettings,
  theme: ThemeShellBackgroundSource
): BackgroundSettings {
  if (background.mode !== "none") return background;
  const seed = getThemeShellBackgroundSeedColor(theme);
  return {
    ...background,
    color: normalizeBuilderHexColor(seed, DEFAULT_THEME_PALETTE_BACKGROUND),
  };
}

export function getShellPageBackgroundStyle(
  pageBackground: BackgroundSettings | undefined,
  theme: ThemeShellBackgroundSource
): CSSProperties | undefined {
  const background = resolveShellPageBackground(pageBackground, theme);
  const style = getBuilderBackgroundStyle(background);
  if (!style) return undefined;
  if (getBuilderBackgroundLayerOpacity(background) < 1) {
    return undefined;
  }
  return style;
}

export type ShellBackgroundLayers = {
  inlineBackground?: CSSProperties;
  backdrop?: { style: CSSProperties; opacity: number };
  /**
   * The resolved page background when it is a video with a clip to play, for
   * the surface that can mount a real <video> layer for it.
   *
   * It is reported ALONGSIDE `inlineBackground` rather than instead of it: a
   * video background paints its poster as an ordinary CSS background
   * (`getBuilderBackgroundStyle`), and that still is the whole of the phone,
   * reduced-motion and refused-autoplay fallback. So the surface keeps
   * painting exactly what it painted before this field existed and the layer
   * draws on top of it — the same arrangement section rows use, which is why
   * the fallback cannot drift away from the real thing.
   *
   * A caller that cannot play video — the editor canvas, the theme wizard's
   * pod, an email — simply ignores this field and shows the poster. That is
   * not a gap: the builder canvas shows a SECTION's video background as its
   * poster too, so the page background behaves the way an operator has already
   * learnt a row background behaves.
   */
  video?: BackgroundSettings;
};

export function getShellBackgroundLayers(
  pageBackground: BackgroundSettings | undefined,
  theme: ThemeShellBackgroundSource
): ShellBackgroundLayers {
  const background = resolveShellPageBackground(pageBackground, theme);
  // A video with no clip chosen yet is not a video layer — it is whatever its
  // poster says, exactly as a section row treats the same half-filled setting.
  const video =
    background.mode === "video" && background.videoUrl ? { video: background } : {};
  const style = getBuilderBackgroundStyle(background);
  // No CSS answer at all — a video whose poster has not been chosen. The layer
  // still has something to play, so it must survive this early return.
  if (!style) return video;
  const layerOpacity = getBuilderBackgroundLayerOpacity(background);
  if (layerOpacity < 1) {
    return { backdrop: { style, opacity: layerOpacity }, ...video };
  }
  return { inlineBackground: style, ...video };
}

function readBuilderThemeMargins(styles: BuilderThemeStyles | undefined) {
  return {
    topMargin: Math.max(0, safeThemeNumber(styles?.topMargin, 0)),
    bottomMargin: Math.max(0, safeThemeNumber(styles?.bottomMargin, 0)),
    sideMargins: Math.max(0, safeThemeNumber(styles?.sideMargins, 0)),
    contentWidth: Math.max(0, safeThemeNumber(styles?.contentWidth, 0)),
  };
}

/** Page margin tokens for the preview content wrapper (Themes → Styles). */
export function getBuilderThemePageMarginStyle(styles: BuilderThemeStyles | undefined): CSSProperties {
  if (!styles) return {};
  const { topMargin, bottomMargin, sideMargins, contentWidth } = readBuilderThemeMargins(styles);
  return {
    paddingTop: `${topMargin}px`,
    paddingBottom: `${bottomMargin}px`,
    paddingLeft: `${sideMargins}px`,
    paddingRight: `${sideMargins}px`,
    "--bx-theme-padding-top": `${topMargin}px`,
    "--bx-theme-padding-bottom": `${bottomMargin}px`,
    "--bx-theme-padding-inline": `${sideMargins}px`,
    // 0 means "off". Publishing 100% then makes every row's centring maths
    // resolve to a zero inset, so the token can stay unconditional and the
    // stylesheet never needs to know whether the operator set one.
    "--bx-content-width": contentWidth > 0 ? `${contentWidth}px` : "100%",
  } as CSSProperties;
}

/**
 * Emit saved theme palette + container style tokens for the preview shell root.
 * Page margins apply on `.builder-preview-shell-content`; border radius, blur, and
 * contrast cascade via --lp-* vars on the shell.
 */
export function getBuilderThemeStyleVars(styles: BuilderThemeStyles | undefined): CSSProperties {
  const vars: Record<string, string> = {};
  if (!styles) return vars as CSSProperties;

  const primary = String(styles.primaryColor || "").trim();
  const accent = String(styles.accentColor || "").trim();
  if (primary) vars["--lp-primary"] = primary;
  if (accent) {
    vars["--lp-accent"] = accent;
    vars["--lp-border"] = accentBorderColor(accent);
    vars["--lp-border-soft"] = accentBorderColor(accent);
    vars["--lp-dash-border"] = accentBorderColor(accent);
  }

  const borderThickness = Math.max(0, safeThemeNumber(styles.borderThickness, 1));
  const borderRadius = Math.max(0, safeThemeNumber(styles.borderRadius, 12));
  const containerBlur = Math.max(0, safeThemeNumber(styles.containerBlur, 0));
  const contrastLevel = Math.max(0, Math.min(100, safeThemeNumber(styles.contrastLevel, 0)));
  const { topMargin, bottomMargin, sideMargins } = readBuilderThemeMargins(styles);

  vars["--lp-border-thickness"] = `${borderThickness}px`;
  vars["--lp-radius"] = `${borderRadius}px`;
  vars["--lp-blur"] = `${containerBlur}px`;
  /*
   * The backdrop-filter as a WHOLE, so it can be the keyword `none` rather
   * than a zero-radius blur.
   *
   * `backdrop-filter: blur(0px)` is visually nothing and structurally
   * enormous: any value other than `none` makes the element a containing
   * block for `position: fixed` descendants. Container Blur defaults to 0, so
   * every themed column on every page was quietly capturing anything fixed
   * inside it — the proximity module asked to sit at the centre of the window
   * and landed at the centre of whichever cell it happened to be in, and any
   * modal or overlay rendered inside a column had the same fate.
   *
   * --lp-blur is left in place because legacy.css still reads it.
   */
  vars["--lp-backdrop"] = containerBlur > 0 ? `blur(${containerBlur}px)` : "none";
  vars["--lp-filter"] = contrastLevel > 0 ? `contrast(${1 + contrastLevel / 100})` : "none";
  vars["--bx-theme-padding-top"] = `${topMargin}px`;
  vars["--bx-theme-padding-bottom"] = `${bottomMargin}px`;
  vars["--bx-theme-padding-inline"] = `${sideMargins}px`;

  Object.assign(vars, getThemePaletteRoleVars(styles.palette));
  Object.assign(vars, getThemeButtonVars(styles.palette, styles.treatments, primary));

  return vars as CSSProperties;
}

/**
 * The theme's button STYLE (task 86bctakhj) → CSS vars, layered on top of the
 * palette's button colours. Every Button that follows the theme reads these
 * through `getButtonModuleStyle`, so no button needs editing to pick them up.
 *
 * Outline keeps both palette roles meaningful: the button colour draws the
 * border and the text at rest and becomes the fill on hover, and the button
 * text colour is the text on that hover fill. So switching a filled theme to
 * outline can never leave white text on a transparent button.
 *
 * Nothing is written for a theme that sets neither, so every existing site
 * keeps its exact buttons.
 */
export function getThemeButtonVars(
  palette: BuilderThemePalette | null | undefined,
  treatments: BuilderThemeTreatments | null | undefined,
  fallbackColor = ""
): Record<string, string> {
  const vars: Record<string, string> = {};
  const radius = Number(treatments?.buttonRadius);
  if (treatments?.buttonRadius !== undefined && Number.isFinite(radius)) {
    vars["--lp-button-radius"] = `${Math.max(0, radius)}px`;
  }
  if (treatments?.buttonStyle === "outline") {
    const color = String(palette?.button || fallbackColor || "").trim() || "#214c71";
    const hoverText = String(palette?.buttonText || "").trim() || readableTextOn(color);
    vars["--lp-button-bg"] = "transparent";
    vars["--lp-button-border"] = color;
    vars["--lp-button-text"] = color;
    vars["--lp-button-hover"] = color;
    vars["--lp-button-hover-text"] = hoverText;
  }
  return vars;
}

/** White or near-black, whichever reads better on a '#rrggbb' fill. */
function readableTextOn(fill: string): string {
  const hex = normalizeBuilderHexColor(fill, "");
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast against white vs against #111111 (luminance ~0.0056).
  return (1.05 / (lum + 0.05)) >= ((lum + 0.05) / 0.0556) ? "#ffffff" : "#111111";
}

/**
 * Role palette → CSS vars. `surface` deliberately overwrites the pre-theme
 * `--lp-surface` (both mean "the light ground content sits on"); every other
 * role gets its own var so a dark band can never bleed into a consumer that
 * assumed a light surface. Consumers style as
 * `var(--lp-band, <today's default>)` so an unset role changes nothing.
 *
 * The nav vars are the palette's, not new ones: `--site-nav-bg` and friends
 * already exist with factory fallbacks baked into the CSS, and the navigation
 * module only writes them inline when the operator set a colour by hand. So
 * publishing them here paints the header from the theme while an explicitly
 * styled nav still wins — no CSS change and no markup change.
 */
export function getThemePaletteRoleVars(
  palette: BuilderThemePalette | null | undefined
): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!palette) return vars;
  const set = (name: string, value: string | undefined) => {
    const clean = String(value || "").trim();
    if (clean) vars[name] = clean;
  };
  set("--lp-surface", palette.surface);
  set("--lp-surface-text", palette.surfaceText);
  set("--lp-band", palette.band);
  set("--lp-band-text", palette.bandText);
  set("--lp-inverse", palette.inverse);
  set("--lp-inverse-text", palette.inverseText);
  set("--lp-header-bg", palette.header);
  set("--lp-header-text", palette.headerText);
  set("--lp-button-bg", palette.button);
  set("--lp-button-text", palette.buttonText);

  // Hover has to stay distinguishable from rest, so it is derived rather than
  // asked for — one more slot the model could contradict itself on.
  if (palette.button) set("--lp-button-hover", shadeHexColor(palette.button, -0.14));

  if (palette.header) {
    set("--site-nav-bg", palette.header);
    set("--site-nav-border", "transparent");
  }
  if (palette.headerText) {
    set("--site-nav-link-color", palette.headerText);
    set("--site-nav-link-hover-color", palette.headerText);
    set("--site-nav-link-hover-bg", withHexAlpha(palette.headerText, 0.16));
  }

  // Bands need air around their content or they read as tinted strips rather
  // than sections. Var-driven so a theme WITHOUT a palette resolves to 0 and
  // every existing page keeps its exact spacing.
  if (palette.surface || palette.band) vars["--lp-band-padding"] = "40px";

  return vars;
}

/**
 * Whether a section is a LIGHT ground or a DARK one, for the theme's
 * per-surface button pairs (task 86bctakk0). `undefined` = cannot say, and the
 * section keeps the theme's plain button pair — a photo with no tint, a
 * mostly-transparent colour, a video. Guessing there would swap a button that
 * reads for one that might not.
 *
 *   - a theme band role: `inverse` is dark, `surface` and `band` are light;
 *   - a hero tint over a photo is dark — its text is the inverse text;
 *   - a colour or gradient the section chose is judged by its luminance.
 */
export type SectionSurfaceTone = "light" | "dark";

export function getSectionSurfaceTone(input: {
  background?: BackgroundSettings | null;
  bandRole?: "surface" | "band" | "inverse";
  heroTinted?: boolean;
}): SectionSurfaceTone | undefined {
  if (input.heroTinted) return "dark";
  const background = input.background;
  if (background && background.mode !== "none") {
    // Under half opaque, the page behind decides what the button sits on.
    if (clampBuilderOpacity(background.opacity) < 50) return undefined;
    const colours = background.mode === "color"
      ? [background.color]
      : background.mode === "gradient"
        ? [background.color, background.color2]
        : [];
    const lums = colours
      .map((value) => normalizeBuilderHexColor(value, ""))
      .filter((hex) => /^#[0-9a-f]{6}$/i.test(hex))
      .map(hexLuminance);
    if (!lums.length || lums.length !== colours.length) return undefined;
    const mean = lums.reduce((sum, value) => sum + value, 0) / lums.length;
    // 0.18 is where white text and black text read equally well.
    return mean < 0.18 ? "dark" : "light";
  }
  if (input.bandRole === "inverse") return "dark";
  if (input.bandRole === "surface" || input.bandRole === "band") return "light";
  return undefined;
}

/**
 * The button vars a section of this tone hands its modules. Written on the
 * section, so a Button following the theme (`var(--lp-button-*)`) resolves
 * the pair for the ground it actually sits on. Nothing is written when the
 * theme has no pair for this tone — the root's plain `button` pair then
 * reaches the button exactly as before, so every existing theme renders
 * unchanged.
 */
export function getSectionButtonRoleVars(
  palette: BuilderThemePalette | null | undefined,
  tone: SectionSurfaceTone | undefined,
  treatments?: BuilderThemeTreatments | null
): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!palette || !tone) return vars;
  const fill = String((tone === "dark" ? palette.inverseButton : palette.surfaceButton) || "").trim();
  const text = String((tone === "dark" ? palette.inverseButtonText : palette.surfaceButtonText) || "").trim();
  // An outline theme draws the pair the way `getThemeButtonVars` does at the
  // root — colour on the border and text, fill only on hover — or a section's
  // pair would paint solid buttons back over the theme's outline style.
  if (treatments?.buttonStyle === "outline") {
    if (!fill) return vars;
    vars["--lp-button-bg"] = "transparent";
    vars["--lp-button-border"] = fill;
    vars["--lp-button-text"] = fill;
    vars["--lp-button-hover"] = fill;
    vars["--lp-button-hover-text"] = text || readableTextOn(fill);
    return vars;
  }
  if (fill) {
    vars["--lp-button-bg"] = fill;
    // Derived the same way the root's hover is, so the two cannot drift.
    vars["--lp-button-hover"] = shadeHexColor(fill, -0.14);
  }
  if (text) vars["--lp-button-text"] = text;
  return vars;
}

/** WCAG relative luminance of a '#rrggbb'. */
function hexLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Lighten (amount > 0) or darken (amount < 0) a '#rrggbb' by a fraction. */
function shadeHexColor(hex: string, amount: number): string {
  const normalized = normalizeBuilderHexColor(hex);
  if (!normalized) return hex;
  const channels = [1, 3, 5].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16));
  const shaded = channels.map((value) => {
    const target = amount < 0 ? 0 : 255;
    const moved = Math.round(value + (target - value) * Math.abs(amount));
    return Math.max(0, Math.min(255, moved));
  });
  return `#${shaded.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** '#rrggbb' → 'rgba(r, g, b, a)'. Returns the input unchanged if not hex. */
function withHexAlpha(hex: string, alpha: number): string {
  const normalized = normalizeBuilderHexColor(hex);
  if (!normalized) return hex;
  const [r, g, b] = [1, 3, 5].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Palette vars consumed by CRM form theme tokens on builder/public pages. */
export function getCrmThemePaletteVars(palette: CrmThemePalette | undefined): CSSProperties {
  const vars: Record<string, string> = {};
  if (!palette) return vars as CSSProperties;
  if (palette.primaryColor) vars["--crm-theme-primary"] = palette.primaryColor;
  if (palette.secondaryColor) vars["--crm-theme-secondary"] = palette.secondaryColor;
  if (palette.accentColor) vars["--crm-theme-accent"] = palette.accentColor;
  if (palette.backgroundColor) vars["--crm-theme-background"] = palette.backgroundColor;
  return vars as CSSProperties;
}

/** Form-control tokens for builder/admin shells (radio groups, focused inputs). */
export function getThemeFormControlVars(
  theme: BuilderTheme | undefined,
  palette?: CrmThemePalette
): CSSProperties {
  const vars: Record<string, string> = {};
  const forms = theme?.typography?.forms;
  const radioAccent = forms?.radioAccent || palette?.primaryColor;
  if (radioAccent) vars["--sc-radio-accent"] = radioAccent;
  if (forms?.radioLabel) vars["--sc-radio-label-color"] = forms.radioLabel;
  vars["--sc-field-focus-color"] = forms?.fieldFocus || "#22c55e";
  return vars as CSSProperties;
}

export function builderThemeToCrmPalette(theme: {
  primaryColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  accentColor?: string;
} | null | undefined): CrmThemePalette {
  if (!theme) return {};
  return {
    primaryColor: String(theme.primaryColor || "").trim(),
    secondaryColor: String(theme.secondaryColor || "").trim(),
    backgroundColor: String(theme.backgroundColor || "").trim(),
    accentColor: String(theme.accentColor || "").trim(),
  };
}

export type BuilderThemePaletteSwatch = { label: string; hex: string };

/** Primary, Secondary, Background, and Accent swatches for editor color pickers. */
export function buildBuilderThemePaletteColors(theme: {
  primaryColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  accentColor?: string;
} | null | undefined): BuilderThemePaletteSwatch[] {
  return [
    { label: "Primary", hex: theme?.primaryColor ?? "" },
    { label: "Secondary", hex: theme?.secondaryColor ?? "" },
    { label: "Background", hex: theme?.backgroundColor ?? "" },
    { label: "Accent", hex: theme?.accentColor ?? "" }
  ];
}

export function mergeCrmThemePalette(
  primary: CrmThemePalette | undefined,
  fallback: CrmThemePalette | undefined
): CrmThemePalette {
  const a = primary || {};
  const b = fallback || {};
  return {
    primaryColor: a.primaryColor || b.primaryColor,
    secondaryColor: a.secondaryColor || b.secondaryColor,
    backgroundColor: a.backgroundColor || b.backgroundColor,
    accentColor: a.accentColor || b.accentColor,
  };
}

/** Theme palette + typography vars for builder admin data tables on public pages. */
export function getAdminDataTableThemeStyle(
  themePalette: CrmThemePalette | undefined,
  theme: import("@/lib/builder-template").BuilderTheme | undefined
): CSSProperties {
  return getCrmFormThemeContextStyle(themePalette, theme);
}

/** Theme palette + typography vars for CRM form color tokens on builder/public pages. */
export function getCrmFormThemeContextStyle(
  themePalette: CrmThemePalette | undefined,
  theme: import("@/lib/builder-template").BuilderTheme | undefined
): CSSProperties {
  const vars: Record<string, string> = {
    ...(getCrmThemePaletteVars(themePalette) as Record<string, string>),
  };
  const colors = theme?.typography?.colors;
  if (colors?.text) vars["--bx-text"] = colors.text;
  if (colors?.heading) vars["--bx-heading"] = colors.heading;
  if (colors?.link) vars["--bx-link"] = colors.link;
  return vars as CSSProperties;
}

const HEADING_TEXT_TRANSFORMS = new Set(["none", "uppercase", "lowercase", "capitalize"]);
const HEADING_TEXT_ALIGNS = new Set(["left", "center", "right"]);

function getHeadingFontWeight(settings: Record<string, string>): number {
  const explicit = Number.parseInt(settings.fontWeight ?? "", 10);
  if (Number.isFinite(explicit) && explicit >= 100 && explicit <= 900) {
    return explicit;
  }
  // Backward compatibility for headings saved before the weight selector existed.
  return settings.bold === "false" ? 500 : 800;
}

export function getHeadingModuleStyle(settings: Record<string, string>): CSSProperties {
  const fontSize = Number.parseInt(settings.fontSize ?? "32", 10);
  const color = settings.color || "#18324a";
  const dropShadow = getModuleDropShadowStyle(settings);
  const nudgeTransform = getModuleNudgeTransform(settings);
  const verticalOffset = Number.parseInt(normalizeSignedOffsetValue(settings.verticalOffset, "0"), 10);
  const offsetY = Number.isFinite(verticalOffset) ? verticalOffset : 0;
  const fontFamily = getHeadingFontStack(settings.fontFamily);
  const lineHeight = Number.parseFloat(settings.lineHeight ?? "");
  const letterSpacing = Number.parseFloat(settings.letterSpacing ?? "");
  const textAlign = HEADING_TEXT_ALIGNS.has(settings.textAlign ?? "") ? settings.textAlign : undefined;
  const textTransform = HEADING_TEXT_TRANSFORMS.has(settings.textTransform ?? "")
    ? settings.textTransform
    : undefined;

  return {
    margin: 0,
    fontSize: `${Math.max(Number.isFinite(fontSize) ? fontSize : 32, 10)}px`,
    color,
    ...(fontFamily ? { fontFamily } : {}),
    fontWeight: getHeadingFontWeight(settings),
    fontStyle: settings.italic === "true" ? "italic" : "normal",
    ...(textAlign ? { textAlign: textAlign as CSSProperties["textAlign"] } : {}),
    ...(Number.isFinite(lineHeight) && lineHeight > 0 ? { lineHeight } : {}),
    ...(Number.isFinite(letterSpacing) ? { letterSpacing: `${letterSpacing}px` } : {}),
    ...(textTransform && textTransform !== "none"
      ? { textTransform: textTransform as CSSProperties["textTransform"] }
      : {}),
    textDecoration: settings.underline === "true" ? "underline" : "none",
    textDecorationColor: settings.underline === "true" ? color : undefined,
    textShadow: dropShadow,
    WebkitTextStroke: settings.outline === "true" ? `2px ${color}` : undefined,
    ...(nudgeTransform
      ? {
          position: "relative",
          transform: nudgeTransform,
          ...(offsetY > 0 ? { marginBottom: `-${offsetY}px` } : {}),
          ...(offsetY < 0 ? { marginTop: `${Math.abs(offsetY)}px` } : {})
        }
      : {})
  };
}

export function formatTemplateTimestamp(value: string) {
  if (!value) {
    return "Unknown";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

export function isVideoMedia(url: string | undefined) {
  if (!url) {
    return false;
  }

  return /\.(mp4|mov|m4v|webm|ogg)(\?.*)?$/i.test(url);
}

export function getVideoEmbedSource(value: string | undefined):
  | { kind: "iframe"; src: string; href: string }
  | { kind: "video"; src: string; href: string }
  | null {
  const raw = String(value ?? "").trim();

  if (!raw) {
    return null;
  }

  const iframeSrc = raw.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  const source = normalizeBuilderAssetUrl(iframeSrc || raw);

  if (isVideoMedia(source)) {
    return { kind: "video", src: source, href: source };
  }

  try {
    const url = new URL(source);
    const host = url.hostname.replace(/^www\./, "");

    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
      const videoId =
        host === "youtu.be"
          ? url.pathname.split("/").filter(Boolean)[0]
          : url.pathname.startsWith("/shorts/")
            ? url.pathname.split("/").filter(Boolean)[1]
            : url.pathname.startsWith("/embed/")
              ? url.pathname.split("/").filter(Boolean)[1]
              : url.searchParams.get("v");

      return videoId
        ? {
            kind: "iframe",
            src: `https://www.youtube.com/embed/${videoId}`,
            href: `https://www.youtube.com/watch?v=${videoId}`
          }
        : null;
    }

    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const parts = url.pathname.split("/").filter(Boolean);
      const videoId = host === "player.vimeo.com" ? parts.at(-1) : parts[0];
      return videoId
        ? {
            kind: "iframe",
            src: `https://player.vimeo.com/video/${videoId}`,
            href: `https://vimeo.com/${videoId}`
          }
        : null;
    }

    if (url.protocol === "https:" || url.protocol === "http:") {
      return { kind: "iframe", src: source, href: source };
    }
  } catch {
    if (source.startsWith("/")) {
      return { kind: "video", src: source, href: source };
    }
  }

  return null;
}
