## 2026-12-24 — Add a top menu to the Word cloud panel

The Word cloud's settings panel had grown into one long scroll: the words, the
Discovery tools, then the look. It now has a row of four tabs at the top, the
same four WaveCenter's word cloud has: **Keywords** (the words, weights, Add
Word, Suggest Weights With AI and the paste box), **Discovery** (documents,
web addresses and the web search), **Settings** (Turned Words, Spacing,
Arrangement) and **Style** (Font, Thickness, Word Colours, then the Builder's
usual Label, Background and margin controls). Keywords is open first.

Switching tabs only hides the other three; nothing is thrown away. A list
typed into the paste box, or a set of Discovery results, is still there when
you come back. The arrow keys, Home and End move between tabs, and a screen
reader hears a proper tab list.

Nothing saved changes: the same settings are written under the same names, so
a saved Word cloud is byte-for-byte what it was. No other module's panel looks
different. To let the Builder's usual style controls land under Style rather
than under Keywords, the shared settings-panel builder gained one optional
`chromeAxis` setting; panels that do not use it behave exactly as before.

**Review fix (same day).** Review asked for two test changes, nothing else. A new test now fills the Discovery results list, switches to another tab and back, and checks the same results are still listed, with no second web request. It was broken on purpose (Discovery unmounted when hidden) and failed as it should. A loose check that matched any dropdown now finds the Spacing dropdown specifically.
