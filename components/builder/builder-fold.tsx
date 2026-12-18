"use client";

import type { ReactNode } from "react";

/**
 * One folding item: a button that opens and closes its panel (SC-1122).
 *
 * Kept this small on purpose: slice 2 (SC-1125) reuses it for the audio
 * module's folding transcript. The panel stays in the page when closed (it is
 * only hidden), so site search and Google can read it.
 */
type Props = {
  id: string;
  open: boolean;
  onToggle: () => void;
  heading: ReactNode;
  children: ReactNode;
  className?: string;
};

export function BuilderFold({ id, open, onToggle, heading, children, className }: Props) {
  const buttonId = `${id}-button`;
  const panelId = `${id}-panel`;
  return (
    <div className={["builder-fold", className].filter(Boolean).join(" ")} data-open={open ? "true" : "false"}>
      <button
        type="button"
        id={buttonId}
        className="builder-fold-button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="builder-fold-heading">{heading}</span>
        <span className="builder-fold-mark" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id={panelId} className="builder-fold-panel" role="region" aria-labelledby={buttonId} hidden={!open}>
        {children}
      </div>
    </div>
  );
}
