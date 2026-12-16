## 2026-12-16 — A project invitation link keeps working after it is used or cancelled: accept only a pending link for the invited email

Accepting a project invitation now checks the link is still waiting, is not past its date, and was sent to the email of the account accepting it. A link that was already used or cancelled no longer works, and if joining the project fails the person is told and can try the link again, instead of the failure being hidden. Six new tests cover each case.

Second round: the browser now shows the reason when an invitation is refused instead of loading with no project. Re-joining a project someone was removed from now reports a failed write, and if the link cannot be put back to waiting, the reply no longer promises that trying again will work. Five more tests cover the failing-join cases.
