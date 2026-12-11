/**
 * Teleprompter — turning a file into the words to read (SC-982).
 *
 * Three kinds are read, all inside the browser; nothing is uploaded:
 *   .txt          as it is
 *   .md           with the markdown punctuation taken off (#, **, links)
 *   .docx (Word)  its text, paragraph by paragraph
 *
 * A WORD FILE IS A ZIP. It is read here with the browser's own unzip
 * (DecompressionStream) and about sixty lines of zip directory reading,
 * rather than a library: a teleprompter wants the words and nothing else, so
 * a full Word reader would be a large download for one screen. The cost is
 * that a browser without DecompressionStream (Safari before 16.4) cannot open
 * one — and says so, with the way round it, rather than failing quietly.
 *
 * EVERY REFUSAL NAMES THE FILE TYPE AND WHAT TO DO INSTEAD (CLAUDE.md
 * landmine 17). "Could not read file" would leave Dane guessing whether the
 * file, the browser or the tool was at fault.
 */

export type LoadedScript = { title: string; text: string };

export type Inflate = (data: Uint8Array) => Promise<Uint8Array>;

const PASTE_INSTEAD = 'open it, copy the text and paste it into the Script box';

/** "Intro take 2.docx" → "Intro take 2". */
export function titleFromFileName(name: string): string {
  return String(name || '').replace(/\.[^.\\/]+$/, '').trim();
}

function extensionOf(name: string): string {
  const match = /\.([^.\\/]+)$/.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}

/**
 * The same text, made safe to scroll: one kind of line ending, no trailing
 * spaces, the hard spaces Word and Google Docs leave behind turned into
 * ordinary ones, and never more than one blank line in a row — a script with
 * five blank lines between paragraphs would scroll empty black past the
 * reading line for seconds at a time.
 */
export function tidyText(text: string): string {
  return String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Markdown with its punctuation taken off, leaving what would be said aloud. */
export function plainFromMarkdown(markdown: string): string {
  const lines = String(markdown || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map((line) => {
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return ''; // a rule: --- or ***
      if (/^\s*(```|~~~)/.test(line)) return ''; // a code fence
      return line
        .replace(/^\s{0,3}#{1,6}\s+/, '') // heading marks
        .replace(/\s+#+\s*$/, '')
        .replace(/^\s{0,3}(>\s?)+/, '') // quote marks
        .replace(/^(\s*)[-*+]\s+(\[[ xX]\]\s+)?/, '$1') // bullets and tick boxes
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // pictures
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links keep their words
        .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2') // bold
        .replace(/(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g, '$1') // italic *x*
        .replace(/(?<![\w_])_(?=\S)(.+?)(?<=\S)_(?![\w_])/g, '$1') // italic _x_
        .replace(/~~(.+?)~~/g, '$1')
        .replace(/`([^`]+)`/g, '$1');
    });
  return tidyText(lines.join('\n'));
}

function decodeText(bytes: Uint8Array): string {
  // Windows Notepad still saves "Unicode" as UTF-16 with a two-byte marker.
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

async function browserInflate(data: Uint8Array): Promise<Uint8Array> {
  const Stream = (globalThis as { DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array> })
    .DecompressionStream;
  if (!Stream) {
    throw new Error(`This browser cannot open Word files. In Word or Google Docs, ${PASTE_INSTEAD}.`);
  }
  const stream = new Stream('deflate-raw');
  const writer = stream.writable.getWriter();
  // A damaged file rejects on the reading side below; these two would only
  // repeat that as an unhandled rejection.
  writer.write(data).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

/**
 * One named file out of a zip, or null when the zip does not hold it. Throws
 * when the bytes are not a zip at all.
 */
export async function unzipEntry(
  bytes: Uint8Array,
  name: string,
  inflate: Inflate = browserInflate,
): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The directory's own end marker is the last thing in the file, after an
  // optional comment of up to 65,535 bytes — so look backwards for it.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i -= 1) {
    if (view.getUint32(i, true) === END_OF_DIRECTORY) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder('utf-8');
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== DIRECTORY_ENTRY) throw new Error('not a zip');
    const method = view.getUint16(at + 10, true);
    const packedSize = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const headerAt = view.getUint32(at + 42, true);
    const entryName = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (entryName === name) {
      if (headerAt + 30 > bytes.length || view.getUint32(headerAt, true) !== LOCAL_HEADER) throw new Error('not a zip');
      // The local header repeats the name and carries its OWN extra field,
      // which is often a different length from the directory's.
      const dataAt = headerAt + 30 + view.getUint16(headerAt + 26, true) + view.getUint16(headerAt + 28, true);
      const packed = bytes.subarray(dataAt, dataAt + packedSize);
      if (method === 0) return packed;
      if (method === 8) return inflate(packed);
      throw new Error('packed in a way this cannot open');
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/** The words of a Word document's main text, from its word/document.xml. */
export function textFromWordXml(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('unreadable');
  const paragraphs: string[] = [];
  const walk = (node: Element, into: string[] | null) => {
    let target = into;
    const kind = node.localName;
    if (kind === 'p') {
      // A text box sits INSIDE a paragraph and has paragraphs of its own;
      // each still becomes its own entry, in the order Word wrote them.
      target = [];
    } else if (target) {
      if (kind === 't') target.push(node.textContent || '');
      else if (kind === 'tab') target.push(' ');
      else if (kind === 'br' || kind === 'cr') target.push('\n');
      else if (kind === 'noBreakHyphen') target.push('-');
    }
    for (const child of Array.from(node.children)) walk(child, target);
    if (kind === 'p' && target) paragraphs.push(target.join(''));
  };
  if (doc.documentElement) walk(doc.documentElement, null);
  return tidyText(paragraphs.join('\n\n'));
}

export async function textFromDocx(bytes: Uint8Array, inflate: Inflate = browserInflate): Promise<string> {
  let xml: Uint8Array | null;
  try {
    xml = await unzipEntry(bytes, 'word/document.xml', inflate);
  } catch (err) {
    // The one failure with its own complete sentence is the missing unzip.
    if (err instanceof Error && err.message.startsWith('This browser')) throw err;
    throw new Error(`This file could not be opened as a Word document (it may be damaged). In Word, ${PASTE_INSTEAD}.`);
  }
  if (!xml) {
    throw new Error(`This file has a Word name but no Word text inside it. If you can open it, ${PASTE_INSTEAD}.`);
  }
  try {
    return textFromWordXml(new TextDecoder('utf-8').decode(xml));
  } catch {
    throw new Error(`This Word file opened but its text could not be read. In Word, ${PASTE_INSTEAD}.`);
  }
}

const REFUSALS: Record<string, string> = {
  pdf: `A PDF cannot be read here yet. Open it, select the text, copy it and paste it into the Script box.`,
  doc: `This is an old-style Word file (.doc). In Word, use File › Save As and choose Word Document (.docx), or ${PASTE_INSTEAD}.`,
  rtf: `A Rich Text file (.rtf) cannot be read here yet. Open it and save it as Word (.docx) or plain text (.txt), or ${PASTE_INSTEAD}.`,
  pages: `A Pages file cannot be read here. In Pages, use File › Export To › Word, or ${PASTE_INSTEAD}.`,
  odt: `An OpenDocument file (.odt) cannot be read here yet. Save it as Word (.docx), or ${PASTE_INSTEAD}.`,
  gdoc: `This is a shortcut to a Google Doc, not the document. In Google Docs, use File › Download › Microsoft Word (.docx), or ${PASTE_INSTEAD}.`,
};

export const ACCEPTED_FILES = '.txt,.text,.md,.markdown,.docx,text/plain,text/markdown';

function bytesOf(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('unreadable'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * A chosen file → the script. Rejects with a sentence fit to show as it is.
 */
export async function readScriptFile(file: File, inflate: Inflate = browserInflate): Promise<LoadedScript> {
  const extension = extensionOf(file.name);
  if (REFUSALS[extension]) throw new Error(REFUSALS[extension]);
  const known = ['txt', 'text', 'md', 'markdown', 'docx'].includes(extension);
  if (!known && !/^text\//.test(file.type || '')) {
    const what = extension ? `A .${extension} file` : 'This kind of file';
    throw new Error(`${what} cannot be read here. Use a .txt, .md or Word (.docx) file, or ${PASTE_INSTEAD}.`);
  }
  let bytes: Uint8Array;
  try {
    bytes = await bytesOf(file);
  } catch {
    throw new Error(`"${file.name}" could not be read from this device. Try choosing it again.`);
  }
  let text: string;
  if (extension === 'docx') text = await textFromDocx(bytes, inflate);
  else if (extension === 'md' || extension === 'markdown') text = plainFromMarkdown(decodeText(bytes));
  else text = tidyText(decodeText(bytes));
  if (!text) {
    throw new Error(`"${file.name}" has no text in it, so there is nothing to read out.`);
  }
  return { title: titleFromFileName(file.name), text };
}
