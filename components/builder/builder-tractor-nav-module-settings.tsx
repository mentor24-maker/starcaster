"use client";

import type { BuilderTemplateModule } from "@/lib/builder-template";
import {
  BuilderSchemaModuleSettings,
  type BuilderSettingsSchema
} from "./builder-settings-schema";
import { type BuilderThemePalette } from "./builder-theme-color-field";
import { BuilderProjectDataPicker } from "./builder-project-data-picker";
import {
  PROXIMITY_EFFECT_OPTIONS,
  PROXIMITY_PLACEMENT_OPTIONS,
  proximityIsInline,
  proximityIsContinuous,
  proximityUsesRings
} from "@/lib/proximity-effects";

type Props = {
  module: BuilderTemplateModule;
  onUpdateModule: (updater: (m: BuilderTemplateModule) => BuilderTemplateModule) => void;
  themeColors?: BuilderThemePalette;
};

/*
 * W0/L8 (ticket 86bbjt1b0, 2026-08-29). These two used to be inline style
 * objects — `{ width: "9ch" }` on the three number inputs and
 * `{ marginLeft, fontSize, minWidth }` on the slider readouts. Both are the
 * per-field width W0 forbids by name ("NEVER give a field its own width"),
 * and the first one was visible: Position X, Position Y and Z-Index rendered
 * 91px wide inside a 164px slot and stopped 74px short of the block's right
 * edge, while `Sits` directly above them ran to it. That is L8's notch.
 *
 * There is no replacement width here on purpose. The shared `.is-lattice`
 * rule already sizes every `input[type="number"]` in a column to its track,
 * so the fix is the deletion; anything added back would be the same bug in a
 * different unit. The readout keeps its own track in
 * `_builder-react-overrides.css`, the way L6a gives a button a track rather
 * than its natural width.
 */
const RANGE_READOUT_CLASS = "builder-tractor-nav-readout";

function isLinearSizing(settings: Record<string, string>): boolean {
  return (settings.sizingMode || "linear") === "linear";
}

/*
 * Gates, 2026-08-17. The module now draws one of several proximity effects,
 * and most of these controls belong to exactly one of them — Ring Count means
 * nothing to a Glow, Reach means nothing to Rings (their reach IS the outer
 * ring, and a second number that silently disagreed with the drawn circle
 * would be a control that looks like it works and does not).
 *
 * Nothing is shown greyed out. A dead control is the bug the image-effects
 * work was born from; hiding is the house answer.
 */
function isRings(settings: Record<string, string>): boolean {
  return proximityUsesRings(settings.effect);
}

function isContinuous(settings: Record<string, string>): boolean {
  return proximityIsContinuous(settings.effect);
}

export function BuilderTractorNavModuleSettings({
  module,
  onUpdateModule,
  themeColors = []
}: Props) {
  /*
   * D8 axes (2026-08-10): Content / Structure / Placement / Frame. The rings
   * have no text, so the ring colours, opacity and hover fade sit on Frame —
   * they dress the drawn shape the way a border does.
   *
   * (Replaces the D2 panelColumns pairing of content+layout left, style
   * right.)
   *
   * A1 sort (2026-08-10): the two colours moved into Frame's own Advanced
   * section, but stayed `color` controls — see the note there; the
   * normalizer backfills them, so the A2 conversion would silently revert.
   * Inner Opacity, Opacity Step and Transition stay basic with their note —
   * they are the ring effect's own dial, not a colour, border, shadow or
   * font the theme supplies. Z-Index moved to
   * Placement › Advanced per A5; Position X/Y stay basic, because they are
   * where the rings SIT rather than a nudge off that position (the note on
   * Structure still explains their units).
   *
   * SUPERSEDED 2026-08-13 (master rule A0): the Advanced section is retired.
   * Everything above that "moved into Advanced" now sits LAST on the axis it
   * already names, ordered by D9 (blast radius, descending). The axis
   * assignments and the A2 theme-colour semantics are unchanged — only the
   * collapsing is gone. Kept rather than rewritten: the reasoning is the record.
   */
  const schema: BuilderSettingsSchema = {
    axes: [
      {
        title: "Content",
        // D3: New Tab rides the Dot Link strip instead of its own row.
        // Dot Link narrowed full → text-md so they can share.
        strips: [
          [
            {
              key: "dotUrl",
              label: "Dot Link",
              width: "text-md",
              control: "custom",
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                // A page is stored by reference (page:<id>|/slug) so a rename
                // follows it; a typed https://… address still works.
                <BuilderProjectDataPicker
                  source="pages"
                  valueKind="path"
                  allowSections
                  value={settings.dotUrl || ""}
                  onChange={(next) => set("dotUrl", next)}
                  noneLabel="— No link —"
                  placeholder="https://…"
                  ariaLabel="Dot link"
                />
              )
            },
            {
              key: "dotNewTab",
              label: "New Tab",
              width: "check",
              control: "checkbox",
              rendersVia: "BuilderTractorNavModule"
            }
          ]
        ]
      },
      {
        title: "Structure",
        strips: [
          [
            {
              // First on the axis: it decides what every control below it
              // means, which is the largest blast radius on the module (D9).
              key: "effect",
              label: "Effect",
              width: "select-md",
              control: "select",
              fallback: "rings",
              options: [...PROXIMITY_EFFECT_OPTIONS],
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "dotSize",
              label: "Dot Size",
              width: "num",
              control: "number",
              min: 2,
              max: 100,
              fallback: "10",
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "ringCount",
              label: "Ring Count",
              width: "num",
              control: "number",
              min: 1,
              max: 30,
              fallback: "10",
              visibleWhen: isRings,
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "sizingMode",
              label: "Sizing Mode",
              width: "select-md",
              control: "select",
              fallback: "linear",
              visibleWhen: isRings,
              options: [
                { value: "linear", label: "Linear" },
                { value: "geometric", label: "Power Curve" }
              ],
              rendersVia: "BuilderTractorNavModule"
            }
          ],
          [
            {
              key: "ringStep",
              label: "Ring Step",
              width: "num",
              control: "number",
              min: 2,
              max: 200,
              fallback: "10",
              visibleWhen: (settings) => isRings(settings) && isLinearSizing(settings),
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "outerSize",
              label: "Outer Size",
              width: "num",
              control: "number",
              min: 50,
              max: 1400,
              step: 10,
              fallback: "600",
              // Rings on Linear sizing derive their outer edge from Ring Step,
              // so the number would be inert there and nowhere else.
              visibleWhen: (settings) => !isRings(settings) || !isLinearSizing(settings),
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "curve",
              label: "Curve",
              width: "text-md",
              control: "custom",
              visibleWhen: (settings) => isRings(settings) && !isLinearSizing(settings),
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={0.1}
                    value={settings.curve || "2"}
                    onChange={(event) => set("curve", event.target.value)}
                  />
                  <span className={RANGE_READOUT_CLASS}>{parseFloat(settings.curve || "2").toFixed(1)}</span>
                </>
              )
            }
          ],
          [
            {
              key: "reach",
              label: "Reach",
              width: "num",
              control: "number",
              min: 40,
              max: 2000,
              step: 10,
              fallback: "460",
              visibleWhen: isContinuous,
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "falloff",
              label: "Falloff",
              width: "text-md",
              control: "custom",
              visibleWhen: isContinuous,
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={0.1}
                    value={settings.falloff || "2"}
                    onChange={(event) => set("falloff", event.target.value)}
                  />
                  <span className={RANGE_READOUT_CLASS}>{parseFloat(settings.falloff || "2").toFixed(1)}</span>
                </>
              )
            }
          ],
          [
            {
              key: "reachNote",
              label: "",
              width: "full",
              control: "custom",
              bare: true,
              visibleWhen: isContinuous,
              render: () => (
                <span className="builder-module-offset-hint">
                  Reach is how far away the cursor is first felt, in pixels.
                  Falloff shapes the approach: 1 rises steadily the whole way
                  in, higher numbers hold the effect back until the cursor is
                  close and then open it quickly.
                </span>
              )
            }
          ],
          [
            // Kept whole on Structure: it explains the units for the sizes
            // above AND for the positions on the next axis.
            {
              key: "layoutNote",
              label: "",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <span className="builder-module-offset-hint">
                  Sizes are in pixels. Positions are explained on the Placement
                  axis, where they live.
                </span>
              )
            }
          ]
        ]
      },
      {
        title: "Placement",
        strips: [
          [
            {
              // First on the axis: it decides what Position X and Y are
              // measured FROM, which is the largest blast radius here (D9).
              key: "placement",
              label: "Sits",
              width: "select-md",
              control: "select",
              fallback: "window",
              options: [...PROXIMITY_PLACEMENT_OPTIONS],
              rendersVia: "BuilderTractorNavModule"
            }
          ],
          [
            {
              key: "posX",
              label: "Position X",
              width: "num",
              control: "custom",
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <input
                  type="number"
                  step={1}
                  value={settings.posX || "0"}
                  onChange={(event) => set("posX", event.target.value)}
                />
              )
            },
            {
              key: "posY",
              label: "Position Y",
              width: "num",
              control: "custom",
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <input
                  type="number"
                  step={1}
                  value={settings.posY || "0"}
                  onChange={(event) => set("posY", event.target.value)}
                />
              )
            }
          ],
          [
            {
              key: "zIndex",
              label: "Z-Index",
              width: "num",
              control: "custom",
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <input
                  type="number"
                  step={1}
                  value={settings.zIndex || "-9999"}
                  onChange={(event) => set("zIndex", event.target.value)}
                />
              )
            }
          ],
          [
            {
              key: "placementNote",
              label: "",
              width: "full",
              control: "custom",
              bare: true,
              render: ({ settings }) => (
                <span className="builder-module-offset-hint">
                  {proximityIsInline(settings.placement) ? (
                    <>
                      <strong>In Place:</strong> the effect sits where this
                      module sits — centred across its cell, at the module's own
                      point in the column — and scrolls with the page. Position
                      X and Y nudge it from there, in pixels; positive Y moves
                      it up. A negative Z-Index is treated as 0 here, because
                      behind the cell&rsquo;s own background means invisible.
                    </>
                  ) : (
                    <>
                      <strong>Window Center:</strong> the effect is pinned to the
                      middle of the browser window and does not scroll — the
                      cell it lives in has no bearing on where it appears.
                      Position X and Y are pixels from that centre; positive Y
                      moves it up. Choose <em>In Place</em> if you want it to
                      belong to this cell.
                    </>
                  )}
                </span>
              )
            }
          ]
        ],
        // A5 withdrawn with Advanced (A0): a nudge is now sorted last on
            // Placement rather than hidden — same de-emphasis, one glance away.
      },
      {
        title: "Frame",
        strips: [
          [
            {
              key: "innerOpacity",
              label: "Inner Opacity",
              width: "text-md",
              control: "custom",
              visibleWhen: isRings,
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={settings.innerOpacity || "90"}
                    onChange={(event) => set("innerOpacity", event.target.value)}
                  />
                  <span className={RANGE_READOUT_CLASS}>{settings.innerOpacity || "90"}%</span>
                </>
              )
            },
            {
              key: "opacityStep",
              label: "Opacity Step",
              width: "num",
              control: "number",
              min: 0,
              max: 50,
              fallback: "10",
              visibleWhen: isRings,
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "transition",
              label: "Transition",
              width: "text-md",
              control: "custom",
              visibleWhen: isRings,
              rendersVia: "BuilderTractorNavModule",
              render: ({ settings, set }) => (
                <>
                  <input
                    type="range"
                    min={0}
                    max={500}
                    step={10}
                    value={settings.transition || "0"}
                    onChange={(event) => set("transition", event.target.value)}
                  />
                  <span className={RANGE_READOUT_CLASS}>{settings.transition || "0"}ms</span>
                </>
              )
            }
          ],
          [
            {
              key: "styleNote",
              label: "",
              width: "full",
              control: "custom",
              bare: true,
              visibleWhen: isRings,
              render: () => (
                <span className="builder-module-offset-hint">
                  Opacity Step is % per ring; Transition is the hover fade in ms.
                </span>
              )
            }
          ],
          [
            {
              key: "color",
              label: "Color",
              width: "color",
              control: "color",
              dialogLabel: "Effect color",
              fallback: "#0000ff",
              rendersVia: "BuilderTractorNavModule"
            },
            {
              key: "dotHoverColor",
              label: "Hover Color",
              width: "color",
              control: "color",
              dialogLabel: "Dot hover color",
              fallback: "#ffffff",
              visibleWhen: isRings,
              rendersVia: "BuilderTractorNavModule"
            }
          ]
        ],
        // A2 theme values, sorted last on Frame (D9).
        // Both stay `color` controls rather than becoming `theme-color` (A2):
        // normalizeBuilderModuleSettingsForType backfills an empty color /
        // dotHoverColor with its hex on EVERY load, so "give it back to the
        // theme" would appear to work and silently revert on the next reload.
        // The A2 conversion needs those two backfill lines in
        // lib/builder-client/builder-template.ts to go first.
      }
    ]
  };

  return (
    <div className="builder-tractor-nav-module-settings">
      <BuilderSchemaModuleSettings
        schema={schema}
        module={module}
        onUpdateModule={onUpdateModule}
        themeColors={themeColors}
      />
    </div>
  );
}
