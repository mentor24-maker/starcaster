## 2026-12-17 — Remove the unused Digital Clone screen's addresses

The old "Personas" screen was no longer reachable from any page, but the server
still answered its addresses. We removed the addresses, the old screen file and
the script behind the account sign-up feature, and added a test that fails if
any of them comes back. Nothing a client sees changes.
