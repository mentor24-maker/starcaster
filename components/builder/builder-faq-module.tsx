"use client";

import { useId, useState } from "react";
import { faqFlag, initialOpenIds, parseFaqItems, shownFaqItems, toggleOpen } from "@/lib/faq";
import { sanitizeRichTextHtml } from "@/lib/sanitize-html";
import { BuilderFold } from "./builder-fold";
import { BuilderOnlyNote } from "./builder-only-note";

/**
 * Questions and answers (SC-1122): each question is a button that opens and
 * closes its answer. Works by keyboard (a real button), says whether it is
 * open (aria-expanded / aria-controls), and keeps closed answers in the page
 * so site search and Google can read them.
 *
 * LIVE SITE: with nothing to show, renders nothing at all (landmine 16).
 */
type Props = {
  settings: Record<string, string>;
  liveSite?: boolean;
};

export function FaqModule(props: Props) {
  // The open list is seeded once per mount. In the Builder canvas the module
  // stays mounted while its settings change, so the two switches are part of
  // the key: flipping either remounts it with a fresh open list.
  const { settings } = props;
  return <FaqList key={`${faqFlag(settings.firstOpen)}-${faqFlag(settings.onlyOneOpen)}`} {...props} />;
}

function FaqList({ settings, liveSite = false }: Props) {
  const all = parseFaqItems(settings.items);
  const items = shownFaqItems(all);
  const single = faqFlag(settings.onlyOneOpen);
  const firstOpen = faqFlag(settings.firstOpen);
  const base = useId().replace(/:/g, "");
  const [open, setOpen] = useState<string[]>(() => initialOpenIds(items, firstOpen));

  if (items.length === 0) {
    return (
      <BuilderOnlyNote liveSite={liveSite}>
        {all.length === 0
          ? "Add questions in this module's settings to build the list."
          : "None of these questions can be shown yet: each needs question text."}
      </BuilderOnlyNote>
    );
  }

  const skipped = all.length - items.length;
  return (
    <div className="builder-faq" data-single={single ? "true" : "false"}>
      {items.map((item) => (
        <BuilderFold
          key={item.id}
          id={`${base}-${item.id}`}
          open={open.includes(item.id)}
          onToggle={() => setOpen((current) => toggleOpen(current, item.id, single))}
          heading={item.question}
        >
          <div className="builder-faq-answer" dangerouslySetInnerHTML={{ __html: sanitizeRichTextHtml(item.answer) }} />
        </BuilderFold>
      ))}
      {skipped > 0 ? (
        <BuilderOnlyNote liveSite={liveSite}>
          {skipped} item{skipped === 1 ? " has" : "s have"} no question and {skipped === 1 ? "is" : "are"} not shown.
        </BuilderOnlyNote>
      ) : null}
    </div>
  );
}
