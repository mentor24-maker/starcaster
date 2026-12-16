## 2026-12-16 — Three saves report success when the database said no (SC-1074)

Three places treated "the database refused or could not be read" as "nothing there". Disconnecting a Facebook Page said it worked even when the saved access stayed. Saving the support email and phone could replace a client's whole site-settings record if the read failed. Deleting a project could delete a picture another project still uses if the "is it used elsewhere?" check failed. Each now stops and reports the failure. A missing table or column still counts as "nothing there". New tests cover all three.
