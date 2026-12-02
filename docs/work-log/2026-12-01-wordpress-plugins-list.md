## 2026-12-01 — Generate a list of the Top 20 Wordpress plugins to replicate (#1139)

Dane asked for a ranked list of WordPress plugins worth rebuilding as StarCaster
modules, to guide which modules come next. The list is now in
`docs/WORDPRESS_PLUGINS_TO_REPLICATE.md`.

It started from wordpress.org's 300 most-installed plugins, using the
directory's own install counts read on this date. Plugins that only work behind
the scenes were cut: security, speed, backups, database tools and the WordPress
editor itself. Plugins StarCaster already covers were cut too, and both groups
are named in the doc so nothing disappears silently.

The 20 that are left are ranked by how many sites use them and how likely a
small business or club client is to want them. Each one names the StarCaster
module that comes closest, or says there is nothing yet. An online shop, smarter
forms and photo galleries are at the top. No code changed.
