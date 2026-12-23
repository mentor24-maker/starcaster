## 2026-12-22 — CRM inventory: read older-list addresses from the linked person (#1312)

The inventory counted every older contact that is linked to a person as "no address", because the older Contacts list stores the address on the person record and leaves its own e-mail column empty. The report now reads the person's address first, so those people are counted and can be matched against the CRM list. The footnote about "repeats" was also reworded: it counts addresses that appear more than once, not the extra rows.
