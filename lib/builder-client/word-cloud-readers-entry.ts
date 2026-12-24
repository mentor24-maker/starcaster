/**
 * The PDF and Word readers for the Word cloud's Discovery (SC-1149), built on
 * their own into public/word-cloud-readers.js (`npm run build:word-cloud-readers`).
 *
 * They are NOT imported by the Builder's own bundle, and that is the point:
 * pdfjs-dist and mammoth are large, and public/builder-bundle.js is one file
 * every Builder page loads. The panel loads this file only when a document is
 * actually read (word-cloud-document-text.ts, `loadWordCloudReaders`).
 *
 * Ported from WaveCenter's app/lib/documentText.ts (WC-363). Everything runs
 * in the browser: a document's contents are never sent anywhere.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
// Importing the worker puts it on globalThis.pdfjsWorker, which pdfjs then runs
// in the page itself, so no second file has to be found at a guessed address.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import mammoth from "mammoth";

export async function pdfText(data: ArrayBuffer): Promise<string> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      pages.push(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""));
    }
    return pages.join("\n\n");
  } finally {
    await task.destroy();
  }
}

type DocxElement = { type: string; value?: string; children?: DocxElement[] };

/** As mammoth's own extractRawText, which drops a line break and so glues the words either side of it. */
function elementText(element: DocxElement): string {
  if (element.type === "text") return element.value ?? "";
  if (element.type === "tab") return "\t";
  if (element.type === "break") return "\n";
  return (element.children ?? []).map(elementText).join("") + (element.type === "paragraph" ? "\n\n" : "");
}

export async function docxText(data: ArrayBuffer): Promise<string> {
  let text = "";
  // mammoth reads `arrayBuffer` in a browser and `buffer` under Node (the tests).
  await mammoth.convertToHtml({ arrayBuffer: data, buffer: data } as unknown as { arrayBuffer: ArrayBuffer }, {
    // The words are taken from the document as read; nothing is left to turn into HTML.
    transformDocument: (document: DocxElement) => {
      text = elementText(document);
      return { ...document, children: [] };
    }
  } as Parameters<typeof mammoth.convertToHtml>[1]);
  return text;
}

export const wordCloudReaders = { pdfText, docxText };
export type WordCloudReaders = typeof wordCloudReaders;

if (typeof window !== "undefined") (window as unknown as { WordCloudReaders?: WordCloudReaders }).WordCloudReaders = wordCloudReaders;
