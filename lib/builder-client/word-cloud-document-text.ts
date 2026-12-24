/**
 * The words of a PDF or Word document (SC-1149, the Word cloud's Discovery),
 * read where the file is: in the browser, so nothing is uploaded or stored.
 * Ported from WaveCenter's app/lib/documentText.ts (WC-363).
 *
 * The readers (Mozilla's pdfjs-dist and mammoth) are not part of the Builder's
 * bundle. They are their own file, public/word-cloud-readers.js, added to the
 * page the first time a document is read, so no Builder page grows by them.
 */
import type { WordCloudReaders } from "./word-cloud-readers-entry";

export type DocumentKind = "pdf" | "docx";

export const WORD_CLOUD_DOCUMENT_BYTES_MAX = 10 * 1024 * 1024;

export function documentKind(name: string): DocumentKind | null {
  return /\.pdf$/i.test(name) ? "pdf" : /\.docx$/i.test(name) ? "docx" : null;
}

/** Why a chosen file cannot be a source, or null. Said after the file's name. */
export function documentProblem(file: { name: string; size: number }): string | null {
  if (!documentKind(file.name)) return "is not a .pdf or .docx file";
  if (file.size > WORD_CLOUD_DOCUMENT_BYTES_MAX) return `is over the ${Math.round(WORD_CLOUD_DOCUMENT_BYTES_MAX / (1024 * 1024))} MB limit`;
  return null;
}

const READERS_SRC = "/word-cloud-readers.js";
let loading: Promise<WordCloudReaders> | null = null;

/** Add the readers' file to the page, once, and hand back what it provides. */
export function loadWordCloudReaders(): Promise<WordCloudReaders> {
  const ready = (window as unknown as { WordCloudReaders?: WordCloudReaders }).WordCloudReaders;
  if (ready) return Promise.resolve(ready);
  if (!loading) {
    loading = new Promise<WordCloudReaders>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = READERS_SRC;
      script.async = true;
      script.onload = () => {
        const loaded = (window as unknown as { WordCloudReaders?: WordCloudReaders }).WordCloudReaders;
        if (loaded) resolve(loaded);
        else reject(new Error("The document readers loaded but did not start."));
      };
      script.onerror = () => reject(new Error("The document readers could not be loaded."));
      document.head.appendChild(script);
    }).catch((err) => {
      // A failed load may be tried again, not remembered as failed for the whole visit.
      loading = null;
      throw err;
    });
  }
  return loading;
}

export type DocumentFile = { name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> };

/** The document's words, or why it cannot be read (said after its name). Never throws. */
export async function readDocumentText(
  file: DocumentFile,
  load: () => Promise<Pick<WordCloudReaders, "pdfText" | "docxText">> = loadWordCloudReaders
): Promise<{ text: string } | { problem: string }> {
  const problem = documentProblem(file);
  if (problem) return { problem };
  const kind = documentKind(file.name)!;
  try {
    const data = await file.arrayBuffer();
    // A password-protected Word file is not the zip a .docx is, but the old Office container.
    if (kind === "docx" && new Uint8Array(data, 0, Math.min(2, data.byteLength)).join() === "208,207") {
      return { problem: "is password-protected, or an old .doc file, so it could not be read" };
    }
    const readers = await load();
    const text = kind === "pdf" ? await readers.pdfText(data) : await readers.docxText(data);
    if (!text.trim()) return { problem: kind === "pdf" ? "has no text to read: it looks like scanned pictures of pages" : "has no text to read" };
    return { text };
  } catch (err) {
    if (err instanceof Error && err.name === "PasswordException") return { problem: "is password-protected, so it could not be read" };
    if (err instanceof Error && /readers could not be loaded|did not start/.test(err.message)) {
      return { problem: "could not be read because the document readers could not be loaded; reload the page and try again" };
    }
    console.error("word cloud discovery: could not read a document:", err);
    return { problem: "could not be read; it may be damaged" };
  }
}
