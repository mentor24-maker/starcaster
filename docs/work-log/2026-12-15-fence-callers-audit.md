## 2026-12-15 — List every outside service still calling www.starcaster.pro and move it to app.starcaster.pro (SC-1047)

We checked every address an outside service calls StarCaster on, because a fence added on 2026-11-30 refuses anything that is not on app.starcaster.pro. Besides the email webhook, the Facebook, Instagram, X and Google Calendar sign-in returns are refused the same way (they land on starcaster.pro, which forwards to www). That is filed as SC-1049, because changing those needs Dane's logins on each provider. The list is on the SC-1047 ticket.

The only code change is a comment in the fence's file: it now says outside services must use app.starcaster.pro and why www looked right before. The fence itself is unchanged.
