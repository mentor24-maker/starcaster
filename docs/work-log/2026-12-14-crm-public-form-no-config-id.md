## 2026-12-14 — Remove the CRM config id from the public form response (SC-1025)

Anyone on the internet could ask for a client's contact form and be told the id of the contact list behind it. The break-ins that id enabled were closed earlier (SC-1018), so this stops handing it out at all. Published forms used to send that id back when a visitor submitted, so the submit step now works the list out from the form itself. Old embedded forms that still send the list id keep working. A signed-in editor still sees the id.
