## 2026-12-17 — Encrypt parked Facebook Page keys and clear out expired ones

When someone connects Facebook and manages several Pages, the choices wait in a holding table until they pick one. Those parked keys are now stored encrypted, the same way the final one is. Expired parked rows are deleted whenever a new one is written, and the holding table's contents are left out of the weekly copy to the development machine. Tests cover each of the three.

Second pass after review: if clearing out expired rows fails, a warning is now logged (the connection still goes ahead). If saved keys cannot be read, the person is told the saved keys could not be read instead of being told the sign-in expired. A refused save of the parked choices is now reported instead of passed off as done. The development-copy note now says this table stays off the copy.
