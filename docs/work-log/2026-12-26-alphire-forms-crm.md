## 2026-12-26 — Restyle the forms on StarCaster's CRM, Contacts and Settings screens to Alphire UX

Every box on the CRM, Contacts, Segments and Settings screens now has a label
that is tied to it, so a screen reader and a click on the label both reach the
box. Labels line up on the left at one shared size, and boxes are sized to what
goes in them (a name, a sentence, a number) instead of stretching across the
whole screen.

The change is fenced to those admin screens, so a form on a client's published
page looks exactly as it did. A new check, F1, fails the build if one of these
three screens gets a box with no label, and prints how many unlabelled boxes
the other screens still have, so the next tickets know where to start. Inline
widths and colours on these screens moved into the stylesheet.

Review round 1: the Add and Edit Contact form in the CRM runs its labels and
boxes together on one line once boxes stopped stretching, so each pair now sits
in its own block with the label tied to its box. Contacts filter boxes sit in
the table's header cells, so the "fill your cell" rule now covers header cells
too and the table keeps its old width. On a phone, label and box stack instead
of squeezing the box to a sliver. Web-address and email boxes with no type
(Website, social links) take the long width, a width class still beats the
shared rule for number and date boxes, the CRM form preview (which shows the
client's own form) is left alone, and only real headings get the larger size.

### Second review round (Edit Project and the CRM form editor)

Two screens broke when the boxes stopped being full width. On Edit Project, the two columns were forced wider than the page by the fixed-width boxes, so the right-hand cards ran off the edge; the columns can now shrink. In the CRM form editor, the caption and box in each setting only sat on separate lines because the box was full width; they now stack at every width. I then compared every screen that carries the new form styles, with the styles on and off, at 1440 and 1024 pixels wide, and found no other screen that scrolls sideways more than before.

Fourth round: on a phone, the Edit Project boxes had shrunk to a sliver because a rule from the last round kept the two-column label layout at every width. Under 721 pixels the label now sits above the box, the box takes the full row, and the small help lines lose their left indent.

Fifth round (Dane chose plan A): the box-width rule used to reach every box on
these screens, and each round turned up another form that had only lined up
because its boxes stretched. The rule now reaches only forms that have been
moved to the new layouts and opened, so every other box keeps today's width.
That puts the History and Email forms on CRM Edit Contact, the Invitations
signup link, the Follow-ups and Find panels and the Contacts Explore filters
back as they were. The Add and Edit Contact form also stays at the left of the
page instead of the middle. On the local test project, no box outside the new
layouts changed width at 1440 or 1024 pixels wide.
