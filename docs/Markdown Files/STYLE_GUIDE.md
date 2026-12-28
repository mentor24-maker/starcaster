# Application Official Style Guide & Core UI Conventions

> **Supporting doc.** Agent quick-reference UI rules live in [`.cursorrules`](../.cursorrules). Full CSS blueprints remain below. Project canon: [`AI_AGENT_HANDOFF.md`](AI_AGENT_HANDOFF.md).


*Last Updated: 2026-04*

## 0. Development Philosophy & Workflow

### The Craftsman Mindset
We are not a company trying to rush a product to market ASAP. We have the time, and the mandate, to act as skilled craftsmen. Our goal is to build a next-gen application in the most efficient and elegant way possible. Every cycle should be approached as if we are constructing a magnum opus. We must continuously look for opportunities to clean up, straighten up, streamline, and improve the application—from the deepest infrastructure up to the polished UX.

### Workflow Protocols
To preserve the integrity of our monolithic architecture and reduce frustrating revision cycles, all development must adhere to these strict disciplines:
1. **Zero "Hacky" Edits**: We do not use brute-force or overly broad string-replacement scripts. All code modifications must use precise, line-targeted tools to prevent collateral damage.
2. **Mandatory Discovery Phase**: Before writing any code, we must conduct thorough searches (`grep`, etc.) to trace execution paths and verify existing DOM structures. Assumptions are prohibited.
3. **Planning Over Execution**: For anything non-trivial, we will pause and draft a structural Implementation Plan for review *before* altering code. This ensures alignment and prevents convoluted logic.
4. **Surgical Precision**: Large files (like `devAgent.js` or `index.html`) are highly sensitive. Edits to these files must be treated as surgical procedures, deeply respecting the existing state, asynchronous flows, and monolithic nature of the code.


## 1. Global Component Paradigm: Buttons
*Retired on 2026-11-15 (SC-811).* Superseded by Alphire UX 3.1 to 3.11 (was `UI_RULES.md` C9, 2026-11-05): four kinds, `btn` (outlined secondary), `btn btn-primary`, `btn btn-save`, `btn btn-danger`, at two heights. `btn-ghost` is only an alias of `btn` now.

## 2. Global Typography Matrix
*Retired on 2026-12-27 (SC-1182).* Superseded by the Alphire UX rulebook, section 2 (text sizes, line heights and ink colours; see `docs/ALPHIRE_UX.md`).

## 3. Form Administration Standards
*Retired on 2026-11-15 (SC-811).* Now Alphire UX 6.2 to 6.4 (see `docs/ALPHIRE_UX.md`).

## 4. "Pod" Data Layouts & Navigation Anchors
*Retired on 2026-12-27 (SC-1182).* A page of links to other pages is a compact grid of tiles: Alphire UX 10.9, with line icons at stroke width 1 (10.1).

## 5. Instructional Text Purge
*Retired on 2026-11-15 (SC-811).* Now Alphire UX 4.3: one line under the title, one sentence of 150 characters or fewer.
