## 2026-11-29 — Let the AI door send PDFs to Mistral through its document reader (#1124)

When a feature sends a PDF to the AI door, the door tries the AI providers in
order until one answers. Mistral was always skipped for PDFs, because its chat
service does not accept them, so a PDF request had one fewer backup.

Mistral does have a separate document reader that turns a PDF into text. The
door now uses it: it hands Mistral's reader the PDF, takes the text back, and
sends that text to Mistral's normal chat in place of the PDF. If the reader is
out of credit the door moves on to the next provider; if it refuses for any
other reason, the error says it was Mistral's document reader. The reader
charges per page, so each reader call is now recorded in AI spend with its page
count.

Tests prove a PDF request still gets an answer with every provider ahead of
Mistral switched off, and they fail if Mistral is marked unable to read PDFs
again.
