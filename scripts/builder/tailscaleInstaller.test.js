'use strict';

/**
 * SC-952 — the two Tailscale-facing installers accept whichever launchd job
 * keeps tailscaled running on our socket, and never start a second one.
 *
 * Spirality's SP-492 moves tailscaled from StarCaster's desktop-session job
 * (com.starcaster.tailscaled) to a system service (com.spirality.tailscaled in
 * /Library/LaunchDaemons) on the same state folder and socket. Before this,
 * install_browser_door.sh asked launchd about the one fixed label, so it would
 * have called that working tunnel "NOT loaded" and refused to install; and
 * install_tailscale.sh would have killed the system service's tailscaled as one
 * "started by hand" and loaded a second copy beside it.
 *
 * EVERY TEST RUNS THE REAL SCRIPTS against fakes: launchctl, tailscale,
 * tailscaled, pgrep, sleep, curl and doppler are stand-ins on PATH, HOME is a
 * throwaway folder, and TAILSCALED_PLIST_DIRS points the job search at
 * throwaway LaunchAgents/LaunchDaemons folders. No test reads or touches this
 * machine's real Tailscale, and a refusal that stopped happening could only
 * ever "load" a job into the fake launchctl's call log.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..');
const TAILSCALE = path.join(REPO, 'scripts', 'install_tailscale.sh');
const DOOR = path.join(REPO, 'scripts', 'install_browser_door.sh');

const SYSTEM_LABEL = 'com.spirality.tailscaled';
const OURS = 'com.starcaster.tailscaled';

function write(file, body, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, mode ? { mode } : undefined);
}

/**
 * A sandbox: fake tools, a home that says it is the Mini, and the two plist
 * folders. `gui` / `system` name the labels the fake launchctl reports loaded.
 */
function sandbox(t, { gui = [], system = [], systemNoPid = [], guiNoPid = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tailscale-installer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  const agents = path.join(home, 'Library', 'LaunchAgents');
  const daemons = path.join(dir, 'Library', 'LaunchDaemons');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(agents, { recursive: true });
  fs.mkdirSync(daemons, { recursive: true });
  // The role checks read ~/.alphire-node; both roles belong to the Mini.
  write(path.join(home, '.alphire-node'), 'mac-mini\n');
  const calls = (name) => path.join(dir, `${name}.calls`);

  write(path.join(bin, 'launchctl'), `#!/bin/bash
echo "$*" >> ${JSON.stringify(calls('launchctl'))}
GUI=",$FAKE_GUI_LOADED,"; SYS=",$FAKE_SYSTEM_LOADED,"
case "$1" in
  list)
    if [ $# -ge 2 ]; then
      case "$GUI" in *",$2,"*)
        case ",$FAKE_GUI_NOPID," in *",$2,"*) printf '{\\n\\t"Label" = "%s";\\n};\\n' "$2"; exit 0 ;; esac
        printf '{\\n\\t"PID" = 377;\\n\\t"Label" = "%s";\\n};\\n' "$2"; exit 0 ;; esac
      exit 1
    fi
    printf 'PID\\tStatus\\tLabel\\n'
    IFS=, read -ra L <<< "$FAKE_GUI_LOADED"
    for l in "\${L[@]}"; do [ -n "$l" ] || continue
      case ",$FAKE_GUI_NOPID," in *",$l,"*) printf -- '-\\t0\\t%s\\n' "$l" ;; *) printf '377\\t0\\t%s\\n' "$l" ;; esac
    done
    exit 0 ;;
  print)
    target="$2"; label="\${target##*/}"
    case "$target" in
      system/*) case ",$FAKE_SYSTEM_NOPID," in *",$label,"*) printf '%s = {\\n\\tstate = spawn scheduled\\n\\tlast exit code = 1\\n}\\n' "$target"; exit 0 ;; esac
        case "$SYS" in *",$label,"*) printf '%s = {\\n\\tstate = running\\n\\tpid = 412\\n}\\n' "$target"; exit 0 ;; esac ;;
      gui/*) case "$GUI" in *",$label,"*)
        case ",$FAKE_GUI_NOPID," in *",$label,"*) printf '%s = {\\n\\tstate = spawn scheduled\\n}\\n' "$target"; exit 0 ;; esac
        printf '%s = {\\n\\tstate = running\\n\\tpid = 377\\n}\\n' "$target"; exit 0 ;; esac ;;
    esac
    echo "Could not find service \\"$label\\" in domain" >&2; exit 113 ;;
esac
exit 0
`, 0o755);

  write(path.join(bin, 'tailscale'), `#!/bin/bash
echo "$*" >> ${JSON.stringify(calls('tailscale'))}
ROUTE=${JSON.stringify(path.join(dir, 'route-on'))}
[ "$1" = --socket ] && shift 2
case "$1 $2" in
  "status "*) [ -n "$FAKE_TS_DOWN" ] && { echo "failed to connect to local tailscaled" >&2; exit 1; }; echo "100.64.0.1  mac-mini  dane@  macOS  -"; exit 0 ;;
  "funnel status")
    echo "https://mac-mini.example.ts.net (Funnel on)"
    echo "|-- /     proxy http://127.0.0.1:8080"
    [ -f "$ROUTE" ] && echo "|-- /live proxy http://127.0.0.1:8091"
    exit 0 ;;
  "funnel --bg") touch "$ROUTE"; exit 0 ;;
  "debug prefs") echo '{"ShieldsUp": true}'; exit 0 ;;
esac
exit 0
`, 0o755);
  write(path.join(bin, 'tailscaled'), '#!/bin/bash\nexit 0\n', 0o755);
  write(path.join(bin, 'sleep'), '#!/bin/bash\nexit 0\n', 0o755);
  write(path.join(bin, 'pgrep'), `#!/bin/bash
echo "$*" >> ${JSON.stringify(calls('pgrep'))}
[ -n "$FAKE_PGREP_PID" ] && echo "$FAKE_PGREP_PID"
exit 0
`, 0o755);
  // The door keeper's bare 404, so the browser door install reaches its route.
  write(path.join(bin, 'curl'), "#!/bin/bash\nprintf 'Not found\\n404'\n", 0o755);
  // doppler run ... -- cmd: runs cmd with the door keeper's secret present.
  write(path.join(bin, 'doppler'), `#!/bin/bash
while [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done
shift
BROWSER_DOOR_SECRET=planted exec "$@"
`, 0o755);

  const box = {
    dir, bin, home, agents, daemons, calls,
    socket: path.join(home, '.tailscale', 'tailscaled.sock'),
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: home,
      TAILSCALE_BIN_DIR: bin,
      TAILSCALED_PLIST_DIRS: `${agents}:${daemons}`,
      FAKE_GUI_LOADED: gui.join(','),
      FAKE_SYSTEM_LOADED: system.join(','),
      // Loaded into launchd with no process (crash-looping): no pid line.
      FAKE_SYSTEM_NOPID: systemNoPid.join(','),
      FAKE_GUI_NOPID: guiNoPid.join(','),
    },
    read: (name) => (fs.existsSync(calls(name)) ? fs.readFileSync(calls(name), 'utf8') : ''),
  };
  return box;
}

/** A plist the way Spirality's SP-492 writes its system service. */
function systemPlist(box, { label = SYSTEM_LABEL, socket = box.socket } = {}) {
  write(path.join(box.daemons, `${label}.plist`), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${label}</string>
    <key>UserName</key>
    <string>dane</string>
    <key>StandardErrorPath</key>
    <string>/var/log/spirality-tailscaled.log</string>
    <key>ProgramArguments</key>
    <array>
        <string>/opt/homebrew/opt/tailscale/bin/tailscaled</string>
        <string>--tun=userspace-networking</string>
        <string>--statedir=${path.dirname(socket)}</string>
        <string>--socket=${socket}</string>
    </array>
</dict>
</plist>
`);
}

/** StarCaster's own plist, rendered by the real script for this sandbox. */
function ourPlist(box) {
  const r = run(box, TAILSCALE, ['--print-plist']);
  assert.equal(r.code, 0, r.out);
  write(path.join(box.agents, `${OURS}.plist`), r.stdout);
}

function run(box, script, args, extraEnv = {}) {
  const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { ...box.env, ...extraEnv } });
  return { code: r.status, stdout: r.stdout, out: `${r.stdout}${r.stderr}` };
}

/**
 * The browser door installer refuses to run from a worktree (its schedule would
 * point at a folder that gets deleted), and these tests run from one. So it is
 * run from a copy laid out like a main checkout: the script's own bytes, with
 * lib/ and scripts/lib/ linked from this checkout.
 */
function doorCheckout(box) {
  const root = path.join(box.dir, 'checkout');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.copyFileSync(DOOR, path.join(root, 'scripts', 'install_browser_door.sh'));
  fs.symlinkSync(path.join(REPO, 'scripts', 'lib'), path.join(root, 'scripts', 'lib'));
  fs.symlinkSync(path.join(REPO, 'lib'), path.join(root, 'lib'));
  fs.mkdirSync(path.join(root, 'workers', 'browser-door', 'node_modules'), { recursive: true });
  return path.join(root, 'scripts', 'install_browser_door.sh');
}

const loadsAnything = (calls) => /^(bootstrap|bootout|load|kickstart)\b/m.test(calls);

// --- install_tailscale.sh --------------------------------------------------------

test('install: with the system service loaded, it stops nothing, writes nothing, loads nothing, and names it', (t) => {
  const box = sandbox(t, { system: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Changing nothing: com\.spirality\.tailscaled \(system service, pid 412\)/);
  assert.equal(fs.existsSync(path.join(box.agents, `${OURS}.plist`)), false, 'no plist may be written');
  assert.equal(loadsAnything(box.read('launchctl')), false, `nothing may be loaded:\n${box.read('launchctl')}`);
  assert.equal(box.read('pgrep'), '', 'it must not even look for a tailscaled to stop');
});

test('install: with the system service installed but NOT loaded, it changes nothing and prints the start command', (t) => {
  const box = sandbox(t);
  systemPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes(`sudo launchctl bootstrap system ${path.join(box.daemons, `${SYSTEM_LABEL}.plist`)}`), r.out);
  assert.equal(fs.existsSync(path.join(box.agents, `${OURS}.plist`)), false, 'two would start at the next reboot');
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
  // It may LOOK for a hand-started tailscaled (to say stop it first); it never stops one.
  assert.doesNotMatch(r.out, /Stopping a tailscaled/);
});

test('install: with only com.starcaster.tailscaled (the Mini today), it repairs its own job as before', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`Installed ${OURS.replace(/\./g, '\\.')}`));
  assert.match(box.read('launchctl'), /^bootstrap gui\/\d+ .*com\.starcaster\.tailscaled\.plist$/m);
  assert.match(r.out, /loaded:\s+yes/);
});

test('install: a tailscaled started by hand, with no job behind it, is still taken over', async (t) => {
  const box = sandbox(t);
  // A real process, so "taken over" is observed rather than assumed: pgrep
  // (the fake) names it, and the script must kill it.
  const stray = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => { try { stray.kill('SIGKILL'); } catch { /* gone already */ } });
  const r = run(box, TAILSCALE, [], { FAKE_PGREP_PID: String(stray.pid) });
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(`Stopping a tailscaled started by hand (pid ${stray.pid})`), r.out);
  assert.match(box.read('launchctl'), /^bootstrap gui\/\d+ /m);
  assert.ok(fs.existsSync(path.join(box.agents, `${OURS}.plist`)));
  // The script's `kill` has already landed; the event loop reaps the child now
  // that spawnSync has returned. A 5-second ceiling, so a missed kill fails
  // rather than hanging the suite.
  const alive = await Promise.race([
    new Promise((resolve) => (stray.exitCode !== null || stray.signalCode !== null
      ? resolve(false) : stray.once('exit', () => resolve(false)))),
    new Promise((resolve) => setTimeout(() => resolve(true), 5000).unref()),
  ]);
  assert.equal(alive, false, 'the hand-started copy must have been stopped');
});

test('install: a system service on a DIFFERENT socket is not ours, and does not stop the install', (t) => {
  const box = sandbox(t, { system: ['com.example.tailscaled.other'] });
  systemPlist(box, { label: 'com.example.tailscaled.other', socket: path.join(box.dir, 'elsewhere', 'tailscaled.sock') });
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Installed com\.starcaster\.tailscaled/);
});

test('--status: the system service is reported as the job keeping Tailscale running, not "loaded: no"', (t) => {
  const box = sandbox(t, { system: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, TAILSCALE, ['--status']);
  assert.match(r.out, /^loaded: .*com\.spirality\.tailscaled \(system service, pid 412\)$/m, r.out);
  assert.doesNotMatch(r.out, /^loaded:\s+no$/m);
  assert.match(r.out, /^tailnet:  connected$/m);
  assert.match(r.out, /^funnel:   on$/m);
});

test('--status: with only our own job, it reads as it always did', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  const r = run(box, TAILSCALE, ['--status']);
  assert.match(r.out, /^loaded:   yes — 377\t0\tcom\.starcaster\.tailscaled$/m, r.out);
  assert.doesNotMatch(r.out, /WARNING/);
});

test('--uninstall: does not say production is cut off while the system service keeps Tailscale up', (t) => {
  const box = sandbox(t, { system: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, TAILSCALE, ['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /Production cannot reach/);
  assert.match(r.out, /Tailscale is still running: com\.spirality\.tailscaled/);
});

test('--uninstall: with nothing else keeping Tailscale up, it still warns that production is cut off', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  const r = run(box, TAILSCALE, ['--uninstall']);
  assert.match(r.out, /Production cannot reach the YouTube download helper/);
});

// --- install_browser_door.sh -----------------------------------------------------

test('door --status: with only the system service loaded, the tunnel line names it', (t) => {
  const box = sandbox(t, { system: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, doorCheckout(box), ['--status']);
  assert.match(r.out, /^tunnel:   com\.spirality\.tailscaled \(system service, pid 412\) is loaded/m, r.out);
});

test('door --status: with only com.starcaster.tailscaled loaded, the tunnel line names it', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  const r = run(box, doorCheckout(box), ['--status']);
  assert.match(r.out, /^tunnel:   com\.starcaster\.tailscaled \(desktop-session job, pid 377\) is loaded/m, r.out);
});

test('door --status: with neither loaded, the tunnel reads NOT loaded', (t) => {
  const box = sandbox(t);
  const r = run(box, doorCheckout(box), ['--status']);
  assert.match(r.out, /^tunnel:   NOT loaded — no launchd job runs tailscaled/m, r.out);
  assert.match(r.out, /^verdict:  NOT SERVING/m);
});

test('door install: with neither loaded, it refuses before any route is added or any job loaded', (t) => {
  const box = sandbox(t);
  const r = run(box, doorCheckout(box), []);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Refusing to install: no launchd job keeping tailscaled running/);
  assert.doesNotMatch(box.read('tailscale'), /set-path/, 'no route may be added');
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
});

test('door install: with only the system service loaded, the tunnel no longer stops the install', (t) => {
  const box = sandbox(t, { system: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, doorCheckout(box), []);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Tunnel: com\.spirality\.tailscaled \(system service, pid 412\) keeps Tailscale running/);
  assert.match(box.read('tailscale'), /funnel --bg --yes --set-path \/live http:\/\/127\.0\.0\.1:8091/);
  assert.match(r.out, /^verdict:  serving on \/live$/m);
});

test('door install: with only com.starcaster.tailscaled loaded (the Mini today), it installs as before', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  const r = run(box, doorCheckout(box), []);
  assert.equal(r.code, 0, r.out);
  assert.match(box.read('tailscale'), /set-path \/live/);
});

// --- send-back round 1: the mixed states ------------------------------------------

test('install: ours running beside the system service\'s idle plist — no bare start command, nothing changed', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  systemPlist(box);
  const before = fs.readFileSync(path.join(box.agents, `${OURS}.plist`), 'utf8');
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 1, r.out);
  // Following the old advice ("Start that one instead: sudo launchctl
  // bootstrap ...") started a second tailscaled on the same state folder.
  assert.doesNotMatch(r.out, /Start that one instead/);
  assert.match(r.out, /first stop this one \(.*--uninstall\), THEN start it/);
  assert.match(r.out, /Do not start com\.spirality\.tailscaled while com\.starcaster\.tailscaled is still loaded/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
  assert.equal(box.read('pgrep'), '');
  assert.equal(fs.readFileSync(path.join(box.agents, `${OURS}.plist`), 'utf8'), before, 'our plist must be left as it was');
});

test('--status: ours running beside the system service\'s idle plist warns that both would start at reboot', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, TAILSCALE, ['--status']);
  assert.match(r.out, /^loaded:   yes/m, r.out);
  assert.match(r.out, /WARNING: com\.spirality\.tailscaled \(system service\) is ALSO installed for this socket/);
  assert.match(r.out, /After the next reboot both would start and fight/);
});

test('install: the system service loaded with NO process is Tailscale down — exit non-zero, restart command, its log', (t) => {
  const box = sandbox(t, { systemNoPid: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, TAILSCALE, [], { FAKE_TS_DOWN: '1' });
  assert.notEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /already keeps Tailscale running/);
  assert.match(r.out, /Tailscale is NOT running: com\.spirality\.tailscaled \(system service\)/);
  assert.match(r.out, /Restart it: sudo launchctl kickstart -k system\/com\.spirality\.tailscaled/);
  assert.match(r.out, /its log says why: \/var\/log\/spirality-tailscaled\.log/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
  assert.equal(fs.existsSync(path.join(box.agents, `${OURS}.plist`)), false);
  assert.equal(box.read('pgrep'), '');
});

test('door install: with the system service installed but not loaded, it prints that job\'s start command', (t) => {
  const box = sandbox(t);
  systemPlist(box);
  const r = run(box, doorCheckout(box), []);
  assert.equal(r.code, 1, r.out);
  // install_tailscale.sh refuses in this state, so pointing there is a dead end.
  assert.doesNotMatch(r.out, /Run \.\/scripts\/install_tailscale\.sh first/);
  assert.ok(r.out.includes(`Start it, then run this again: sudo launchctl bootstrap system ${path.join(box.daemons, `${SYSTEM_LABEL}.plist`)}`), r.out);
  assert.doesNotMatch(box.read('tailscale'), /set-path/, 'no route may be added');
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
});

test('--uninstall: with the system service\'s plist idle, it prints that job\'s start command, not "install again"', (t) => {
  const box = sandbox(t, { gui: [OURS] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, TAILSCALE, ['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /until it is installed again/);
  assert.ok(r.out.includes(`sudo launchctl bootstrap system ${path.join(box.daemons, `${SYSTEM_LABEL}.plist`)}`), r.out);
});

// --- send-back round 2: "loaded" is not "running" ----------------------------------

test('--uninstall: system service loaded with NO process is not reported as keeping Tailscale up', (t) => {
  const box = sandbox(t, { systemNoPid: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, TAILSCALE, ['--uninstall'], { FAKE_TS_DOWN: '1' });
  assert.doesNotMatch(r.out, /Tailscale is still running/);
  assert.doesNotMatch(r.out, /can still reach/);
  assert.match(r.out, /loaded but has no tailscaled process yet/);
  assert.match(r.out, /sudo launchctl kickstart -k system\/com\.spirality\.tailscaled/);
  assert.match(r.out, /its log says why: \/var\/log\/spirality-tailscaled\.log/);
});

test('install: ours running (pid 377) beside the system service loaded with no process — Tailscale is UP, change nothing', (t) => {
  const box = sandbox(t, { gui: [OURS], systemNoPid: [SYSTEM_LABEL] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 1, r.out);
  assert.doesNotMatch(r.out, /Tailscale is NOT running/);
  assert.match(r.out, /com\.starcaster\.tailscaled is running Tailscale \(pid 377\)/);
  assert.match(r.out, /cannot start beside it/);
  assert.match(r.out, /remove this one \(.*--uninstall\)/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
  assert.equal(box.read('pgrep'), '');
});

test('install: ours loaded with NO process, system plist idle — Tailscale is NOT running, change nothing', (t) => {
  const box = sandbox(t, { gui: [OURS], guiNoPid: [OURS] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 1, r.out);
  assert.doesNotMatch(r.out, /is running Tailscale now/);
  assert.match(r.out, /Tailscale is NOT running: com\.starcaster\.tailscaled is loaded and has no tailscaled process/);
  assert.match(r.out, /kickstart -k gui\/\d+\/com\.starcaster\.tailscaled/);
  assert.match(r.out, /--uninstall/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
  assert.equal(box.read('pgrep'), '');
});

test('install: both jobs loaded, neither has a process — name both, one must go first', (t) => {
  const box = sandbox(t, { gui: [OURS], guiNoPid: [OURS], systemNoPid: [SYSTEM_LABEL] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /BOTH loaded and neither has a tailscaled process/);
  assert.match(r.out, /One of them must be removed first/);
  assert.doesNotMatch(r.out, /would start a second tailscaled/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
});

test('install: ours loaded with no process, system service running — only one is running', (t) => {
  const box = sandbox(t, { gui: [OURS], guiNoPid: [OURS], system: [SYSTEM_LABEL] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, TAILSCALE, []);
  assert.doesNotMatch(r.out, /two are running/);
  assert.match(r.out, /ALSO loaded \(no process right now/);
  assert.match(r.out, /--uninstall/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
});

test('--status: the system service loaded with no process says Tailscale is not running, not "keeps it running"', (t) => {
  const box = sandbox(t, { systemNoPid: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, TAILSCALE, ['--status'], { FAKE_TS_DOWN: '1' });
  assert.doesNotMatch(r.out, /does not need to be/);
  assert.doesNotMatch(r.out, /keeps Tailscale running/);
  assert.match(r.out, /has NO tailscaled process/);
  assert.match(r.out, /sudo launchctl kickstart -k system\/com\.spirality\.tailscaled/);
  assert.match(r.out, /^tailnet:  NOT connected/m);
});

test('door --status: a loaded job with no process reads NOT running, with the restart command', (t) => {
  const box = sandbox(t, { systemNoPid: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, doorCheckout(box), ['--status'], { FAKE_TS_DOWN: '1' });
  assert.doesNotMatch(r.out, /is loaded and keeps Tailscale running/);
  assert.match(r.out, /^tunnel:   NOT running — com\.spirality\.tailscaled/m, r.out);
  assert.match(r.out, /sudo launchctl kickstart -k system\/com\.spirality\.tailscaled/);
});

test('door install: a loaded job with no process refuses before the door job loads or any route is added', (t) => {
  const box = sandbox(t, { systemNoPid: [SYSTEM_LABEL] });
  systemPlist(box);
  const r = run(box, doorCheckout(box), [], { FAKE_TS_DOWN: '1' });
  assert.equal(r.code, 1, r.out);
  assert.doesNotMatch(r.out, /keeps Tailscale running/);
  assert.match(r.out, /loaded but has no tailscaled process/);
  assert.match(r.out, /sudo launchctl kickstart -k system\/com\.spirality\.tailscaled/);
  assert.doesNotMatch(box.read('tailscale'), /set-path/, 'no route may be added');
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
});

test('when two jobs are loaded, the one WITH a process is the one named, whichever is found first', (t) => {
  const box = sandbox(t, { gui: [OURS], systemNoPid: [SYSTEM_LABEL] });
  ourPlist(box);
  systemPlist(box);
  const r = run(box, doorCheckout(box), ['--status'], { TAILSCALED_PLIST_DIRS: `${box.daemons}:${box.agents}` });
  assert.match(r.out, /^tunnel:   com\.starcaster\.tailscaled \(desktop-session job, pid 377\) is loaded/m, r.out);
});

test('install: system plist idle AND a tailscaled started by hand — stop the hand-started one first', (t) => {
  const box = sandbox(t);
  systemPlist(box);
  const r = run(box, TAILSCALE, [], { FAKE_PGREP_PID: '4242' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /started by hand is running now \(pid 4242\)\. Stop it first, THEN start that job/);
  assert.match(r.out, /kill 4242/);
  assert.equal(loadsAnything(box.read('launchctl')), false, box.read('launchctl'));
});
