## 2026-12-14 — Stop visitors and clients from adding contacts into another client's CRM list (#1201)

Three places let someone add to a client's CRM by naming its list id: the public contact form on any site, adding a contact in the admin, and adding a form in the admin. None of them checked that the list belonged to the project making the request, so anyone who knew an id could plant contacts (or forms) in another client's CRM.

Each now checks first. The list must exist and belong to the project the request is for; otherwise nothing is saved, no email goes out, and the answer is "not found". A request with no project at all is always refused. One thing still to check: whether any production CRM list has a blank project, since those would now be refused. The lane could not read production, so the ticket says so.
