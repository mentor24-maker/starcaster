// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultBackgroundSettings, normalizeLayoutSections } from "@/lib/builder-template";
import { BuilderTemplatePreview } from "./builder-template-preview";

/**
 * SC-964 — the form module fetches a page-visit stamp when it appears on a
 * live page and sends it with the submission; the Builder canvas asks for none.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function submitForm(liveSite: boolean) {
  vi.useFakeTimers();
  const asked: string[] = [];
  const posted: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    asked.push(String(url));
    if (String(url).includes("/api/crm/form-stamp")) return { ok: true, json: async () => ({ data: { stamp: "stamp-1" } }) };
    if (String(url).includes("/api/crm/contact-submit")) {
      posted.push(JSON.parse(String(init?.body ?? "{}")));
      return { ok: true, json: async () => ({ ok: true, data: {} }) };
    }
    if (!String(url).includes("/api/crm/forms/")) return { ok: false, status: 404, json: async () => ({}) };
    return {
      ok: true,
      json: async () => ({ data: { id: "form_1", successMessage: "Thanks", crmConfigId: "crm_1", fields: [{ key: "email", label: "Email", type: "email" }] } })
    };
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <BuilderTemplatePreview
        layoutSections={normalizeLayoutSections([
          { id: "row-1", title: "Row", layout: "single", modules: [{ id: "m-crm-form", type: "crm-form", column: "main", text: "", settings: { crmFormId: "form_1" } }] }
        ])}
        pageBackground={createDefaultBackgroundSettings()}
        showShell={false}
        liveSite={liveSite}
      />
    );
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  await act(async () => {
    container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(4000);
  });
  return { asked, posted };
}

describe("page-visit stamp on the form module", () => {
  it("a live page sends the stamp it fetched", async () => {
    const { posted } = await submitForm(true);
    expect(posted.map((body) => body._stamp)).toEqual(["stamp-1"]);
    expect(container!.textContent).toContain("Thanks");
  });

  it("the Builder canvas asks for no stamp", async () => {
    const { asked, posted } = await submitForm(false);
    expect(asked.some((url) => url.includes("form-stamp"))).toBe(false);
    expect(posted.map((body) => body._stamp)).toEqual([""]);
  });
});
