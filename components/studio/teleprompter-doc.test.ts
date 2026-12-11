// @vitest-environment jsdom
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  plainFromMarkdown,
  readScriptFile,
  textFromDocx,
  textFromWordXml,
  tidyText,
  titleFromFileName,
  unzipEntry,
} from "./teleprompter-doc";

/**
 * Teleprompter (SC-982): a file becomes the words to read. The Word reader is
 * hand-written (a .docx is a zip), so it is tested against a real zip built
 * here byte by byte — including the trap that the header in front of each
 * file carries its own extra field, a different length from the directory's.
 */

type Entry = { name: string; data: Uint8Array; store?: boolean; localExtra?: number };

/** A minimal but genuine zip: local headers, a central directory, an end record. */
function zip(entries: Entry[], comment = ""): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = enc.encode(entry.name);
    const packed = entry.store ? entry.data : new Uint8Array(deflateRawSync(entry.data));
    const extra = new Uint8Array(entry.localExtra || 0);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, entry.store ? 0 : 8, true);
    local.setUint32(18, packed.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, extra.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(10, entry.store ? 0 : 8, true);
    central.setUint32(20, packed.length, true);
    central.setUint32(24, entry.data.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);
    directory.push(new Uint8Array(central.buffer), name);
    parts.push(new Uint8Array(local.buffer), name, extra, packed);
    offset += 30 + name.length + extra.length + packed.length;
  }
  const directorySize = directory.reduce((n, p) => n + p.length, 0);
  const note = enc.encode(comment);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  end.setUint16(20, note.length, true);
  const all = [...parts, ...directory, new Uint8Array(end.buffer), note];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function wordXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`;
}

function docx(body: string, extra: Partial<Entry> = {}): Uint8Array {
  const enc = new TextEncoder();
  return zip([
    { name: "[Content_Types].xml", data: enc.encode("<Types/>") },
    { name: "word/styles.xml", data: enc.encode("<w:styles/>"), store: true },
    { name: "word/document.xml", data: enc.encode(wordXml(body)), localExtra: 9, ...extra },
  ]);
}

function file(name: string, content: string | Uint8Array, type = ""): File {
  return new File([content as BlobPart], name, { type });
}

describe("tidying text", () => {
  it("keeps one blank line between paragraphs and drops Word's hard spaces", () => {
    expect(tidyText("\uFEFFOne\r\ntwo  \r\n\r\n\r\n\r\nThree\u00A0four\n")).toBe("One\ntwo\n\nThree four");
  });

  it("names a script after its file", () => {
    expect(titleFromFileName("Intro take 2.docx")).toBe("Intro take 2");
    expect(titleFromFileName("notes")).toBe("notes");
  });
});

describe("markdown", () => {
  it("takes the punctuation off and leaves what would be said", () => {
    const md = [
      "# Welcome",
      "",
      "This is **important** and _this_ is *too*.",
      "",
      "- first point",
      "- [x] second point",
      "",
      "---",
      "",
      "> A quote, with a [link](https://example.com) in it.",
      "",
      "<!-- a note to self -->",
      "Snake_case_words stay whole, and 2 * 3 * 4 is left alone.",
    ].join("\n");
    expect(plainFromMarkdown(md)).toBe(
      [
        "Welcome",
        "",
        "This is important and this is too.",
        "",
        "first point",
        "second point",
        "",
        "A quote, with a link in it.",
        "",
        "Snake_case_words stay whole, and 2 * 3 * 4 is left alone.",
      ].join("\n"),
    );
  });
});

describe("a Word file", () => {
  const body =
    "<w:p><w:r><w:t>Hello </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>there</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>" +
    "<w:p/>" +
    "<w:p><w:r><w:t>Line one</w:t><w:br/><w:t>line two</w:t><w:tab/><w:t>tabbed</w:t></w:r></w:p>" +
    "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>In a table</w:t></w:r></w:p></w:tc></w:tr></w:tbl>";

  it("reads the words out of the XML, a paragraph at a time", () => {
    expect(textFromWordXml(wordXml(body))).toBe("Hello there.\n\nLine one\nline two tabbed\n\nIn a table");
  });

  it("reads them out of a real zip with the browser's own unzip", async () => {
    // No injected unzip: this is the path a browser takes.
    expect(typeof (globalThis as { DecompressionStream?: unknown }).DecompressionStream).toBe("function");
    expect(await textFromDocx(docx(body))).toBe("Hello there.\n\nLine one\nline two tabbed\n\nIn a table");
  });

  it("reads a file stored without compression too", async () => {
    expect(await textFromDocx(docx("<w:p><w:r><w:t>Stored.</w:t></w:r></w:p>", { store: true }))).toBe("Stored.");
  });

  it("finds one named file among several, and says when it is not there", async () => {
    const bytes = docx(body);
    const styles = await unzipEntry(bytes, "word/styles.xml");
    expect(new TextDecoder().decode(styles as Uint8Array)).toBe("<w:styles/>");
    expect(await unzipEntry(bytes, "word/nothing.xml")).toBeNull();
  });

  it("still finds the directory behind a zip comment", async () => {
    const bytes = zip([{ name: "word/document.xml", data: new TextEncoder().encode(wordXml(body)) }], "made by a test");
    expect(await textFromDocx(bytes)).toContain("Hello there.");
  });

  it("a file that is not a Word document says so, with the way round it", async () => {
    await expect(textFromDocx(new TextEncoder().encode("just some text, not a zip at all"))).rejects.toThrow(
      /could not be opened as a Word document.*copy the text and paste it/,
    );
    const noText = zip([{ name: "mimetype", data: new TextEncoder().encode("x") }]);
    await expect(textFromDocx(noText)).rejects.toThrow(/Word name but no Word text/);
  });
});

describe("choosing a file", () => {
  it("loads a text file as it is, named after the file", async () => {
    expect(await readScriptFile(file("Opening.txt", "Hello.\r\n\r\n\r\n\r\nGoodbye."))).toEqual({
      title: "Opening",
      text: "Hello.\n\nGoodbye.",
    });
  });

  it("loads a markdown file without its punctuation", async () => {
    expect((await readScriptFile(file("talk.md", "## Part one\n\nSay **this**."))).text).toBe("Part one\n\nSay this.");
  });

  it("loads a Word file", async () => {
    const loaded = await readScriptFile(file("Talk.docx", docx("<w:p><w:r><w:t>From Word.</w:t></w:r></w:p>")));
    expect(loaded).toEqual({ title: "Talk", text: "From Word." });
  });

  it("reads a Windows 'Unicode' text file", async () => {
    const words = "Héllo";
    const bytes = new Uint8Array(2 + words.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < words.length; i += 1) {
      bytes[2 + i * 2] = words.charCodeAt(i) & 0xff;
      bytes[3 + i * 2] = words.charCodeAt(i) >> 8;
    }
    expect((await readScriptFile(file("win.txt", bytes))).text).toBe("Héllo");
  });

  it("refuses a PDF by name, with what to do instead", async () => {
    await expect(readScriptFile(file("talk.pdf", "%PDF-1.7", "application/pdf"))).rejects.toThrow(
      /A PDF cannot be read here yet.*paste it into the Script box/,
    );
  });

  it("refuses an old Word file, a Google Doc shortcut and an unknown type, each in its own words", async () => {
    await expect(readScriptFile(file("old.doc", "x"))).rejects.toThrow(/old-style Word file/);
    await expect(readScriptFile(file("plan.gdoc", "x"))).rejects.toThrow(/shortcut to a Google Doc/);
    await expect(readScriptFile(file("clip.mov", "x", "video/quicktime"))).rejects.toThrow(/A \.mov file cannot be read here/);
  });

  it("says an empty file is empty", async () => {
    await expect(readScriptFile(file("blank.txt", "   \n\n"))).rejects.toThrow(/"blank.txt" has no text in it/);
  });
});
