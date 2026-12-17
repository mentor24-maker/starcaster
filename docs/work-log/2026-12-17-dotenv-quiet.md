## 2026-12-17 — Good pull requests fail their GitHub check at random: the password-reset test's results get garbled by printed text (#1271)

GitHub's check was sometimes failing good work. The program that loads the settings file printed a line of its own into the same pipe the test runner uses to report results, and when the two collided the runner could not read the result and failed the whole file, even though every test in it passed. A quick fix went out last night, but it only covered one way of starting the tests. Now the loader is told to stay quiet in the code itself, so any way of running a test is safe. The "Loaded env files" line still shows when you start the dev server by hand.

### Round two (review send-back)

Review found six one-off helper scripts that tests load still printed the settings-loader banner when a test file was run on its own. Each now tells the loader to stay quiet, so no test file can print into the channel the test runner reads. Proof: `env -u DOTENV_CONFIG_QUIET node --test scripts/builder/*.test.js 2>&1 | grep -c "injected env"` prints 0 (8062 pass, 0 fail).
