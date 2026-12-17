## 2026-12-17 — The menu's Alignment setting does nothing on a wide header (SC-1114)

The Navigation module's Left / Center / Right buttons did nothing on a wide
header, because the box holding the links stretched across the whole bar and the
alignment was applied to the bar around it, where there was no room left to move
anything. The alignment now reaches the links themselves (Auto and Custom sizing;
Equal sizing already fills the bar edge to edge, so it is unchanged).

A menu that never had an alignment chosen was treated as "Center" by the settings
panel but drawn at the left. Because the fix would have moved every such menu on
every site, the default is now "Left" in both the renderer and the panel, so those
menus look exactly as they do today and the panel tells the truth.

Three new render checks measure where the link sits in a wide bar for Left, Center
and Right; breaking the fix makes Center and Right fail.

Not done yet, by design: the five sites saved as Right or Center (Dane of Earth,
Alphire AI Agency, Spirality, Bayside Partners, Press Play) will visibly move.
The ticket asks for before/after pictures and Dane's site-by-site choice before merge.
