## 2026-12-17 — Articles have no audio player and questions cannot fold open: add an audio module and a questions-and-answers module (SC-1122, slice 1 of 2)

Added a **Questions and answers** module to the Builder. A page builder adds it, types each question and its answer (the answer is rich text, so it can carry links and lists), and can reorder or remove items. On the live page every question is a button: clicking it, or pressing Enter or Space once it is focused, opens its answer, and doing it again closes it. A screen reader hears whether each one is open. Two switches: "Start with the first item open" and "Allow only one open at a time" (both off to begin with).

Closed answers stay in the page (only hidden), so site search and Google can still read them. With no questions, the Builder says so and the live page shows nothing at all.

The fold itself is one small shared piece (`builder-fold.tsx`), because the audio player (SC-1125, slice 2) reuses it for its folding transcript. That audio player is not part of this change.

Why it matters: Press Play's publishers page has questions that were spelled out in full because there was no module that could fold them. Rebuilding that page with the module is a separate step.
