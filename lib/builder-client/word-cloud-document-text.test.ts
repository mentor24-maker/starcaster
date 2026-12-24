// @vitest-environment node
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { documentKind, documentProblem, readDocumentText, WORD_CLOUD_DOCUMENT_BYTES_MAX } from "./word-cloud-document-text";
import { docxText, pdfText } from "./word-cloud-readers-entry";
import { wordCloudKeywords } from "./word-cloud";

const file = (name: string, bytes: Uint8Array | number[] = [1, 2, 3], size?: number) => {
  const data = Uint8Array.from(bytes);
  return { name, size: size ?? data.length, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
};
const fake = (pdf = "pdf words", docx = "docx words") => async () => ({ pdfText: async () => pdf, docxText: async () => docx });

async function makeDocx(paragraphs: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
  return zip.generateAsync({ type: "uint8array" });
}

/** A one-page PDF whose text is `text`, with a correct cross-reference table. */
function makePdf(text: string): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 12 Tf 20 100 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe("reading a document in the browser (SC-1149)", () => {
  it("only .pdf and .docx files of at most 10 MB are sources", () => {
    expect(documentKind("A.PDF")).toBe("pdf");
    expect(documentKind("notes.docx")).toBe("docx");
    expect(documentKind("old.doc")).toBeNull();
    expect(documentProblem({ name: "a.txt", size: 1 })).toMatch(/not a .pdf or .docx/);
    expect(documentProblem({ name: "a.pdf", size: WORD_CLOUD_DOCUMENT_BYTES_MAX + 1 })).toMatch(/over the 10 MB limit/);
    expect(documentProblem({ name: "a.pdf", size: WORD_CLOUD_DOCUMENT_BYTES_MAX })).toBeNull();
  });

  it("a refused file never loads the readers", async () => {
    let loaded = false;
    const r = await readDocumentText(file("a.txt"), async () => { loaded = true; return (await fake()()); });
    expect(r).toEqual({ problem: "is not a .pdf or .docx file" });
    expect(loaded).toBe(false);
  });

  it("each kind goes to its own reader", async () => {
    expect(await readDocumentText(file("a.pdf"), fake("from pdf", "x"))).toEqual({ text: "from pdf" });
    expect(await readDocumentText(file("a.docx"), fake("x", "from docx"))).toEqual({ text: "from docx" });
  });

  it("an empty read, a protected file, a damaged file and missing readers are each named", async () => {
    expect(await readDocumentText(file("a.pdf"), fake("  "))).toEqual({ problem: expect.stringMatching(/scanned pictures/) });
    expect(await readDocumentText(file("a.docx"), fake("x", ""))).toEqual({ problem: "has no text to read" });
    expect(await readDocumentText(file("a.docx", [208, 207, 17]), fake())).toEqual({ problem: expect.stringMatching(/password-protected, or an old .doc/) });
    const locked = Object.assign(new Error("x"), { name: "PasswordException" });
    expect(await readDocumentText(file("a.pdf"), async () => ({ pdfText: async () => { throw locked; }, docxText: async () => "" }))).toEqual({ problem: expect.stringMatching(/password-protected/) });
    const quiet = console.error;
    console.error = () => {};
    try {
      expect(await readDocumentText(file("a.pdf"), async () => ({ pdfText: async () => { throw new Error("bad"); }, docxText: async () => "" }))).toEqual({ problem: expect.stringMatching(/may be damaged/) });
    } finally {
      console.error = quiet;
    }
    expect(await readDocumentText(file("a.pdf"), async () => { throw new Error("The document readers could not be loaded."); })).toEqual({ problem: expect.stringMatching(/readers could not be loaded/) });
  });

  it("the real Word reader keeps paragraph breaks, so words either side do not glue together", async () => {
    const text = await docxText((await makeDocx(["Coral reef", "Reef coral"])).buffer as ArrayBuffer);
    expect(text).toMatch(/Coral reef\s+Reef coral/);
    const keywords = wordCloudKeywords([text], 10).map((k) => k.text);
    expect(keywords).toContain("reef");
  });

  it("the real PDF reader reads a page's words", async () => {
    const text = await pdfText(makePdf("Coral reef coral reef").buffer as ArrayBuffer);
    expect(text).toContain("Coral reef coral reef");
  });
});
