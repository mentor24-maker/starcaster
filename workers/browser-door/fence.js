'use strict';

/**
 * The fence around a sign-in window (SC-1098): the tab, the pages embedded in
 * it and every tab it opens may only load addresses `check` allows
 * (./door.js checkAddress). A refused page never leaves Chrome; the viewer is
 * shown a short page saying so instead.
 *
 * HOW IT HOLDS, as measured on real Chrome 2026-12-16:
 *  - `Fetch.enable` on the tab pauses every page load in it, each step of a
 *    redirect included, until this file answers.
 *  - An embedded page from another site runs as a target of its own, which the
 *    tab's `Fetch` never sees. `Target.setAutoAttach` on the tab holds each one
 *    still until it has been fenced as well.
 *  - A tab opened by a link or by `window.open` is not covered by either. Only
 *    the same call on the whole BROWSER holds those, so that is made too.
 *  - A tab opened by a Command-click or a middle-click has already asked for its
 *    page by the time it can be held. Those gestures are dropped before they
 *    reach Chrome (./door.js toCdpInput); this file closes such a tab as a
 *    second line where the Chrome is our own.
 *
 * AN ATTACHED CHROME HAS OTHER TABS, and they are OpenClaw's. A tab that did
 * not come from this window is let go at once and never fenced or closed.
 */

const { withTimeout } = require('./chrome.js');

/** Page loads only. A sign-in page's own scripts and pictures are left alone, so sign-ins keep working. */
const PAGE_LOADS = [{ urlPattern: '*', resourceType: 'Document' }];
const HOLD_NEW = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };

/**
 * browser      what ./chrome.js openBrowser returns
 * check        (url, { mainFrame }) -> null when allowed, or { why, host }
 * blockedPage  ({ why, host }) -> the HTML shown in place of a refused page
 * onBlocked    told about each refusal
 * ownBrowser   true when we started this Chrome, so nobody else has tabs in it
 */
async function fenceTab(browser, { check, blockedPage, onBlocked = () => {}, ownBrowser, timeoutMs = 10_000, signal }) {
  const { cdp, targetId: mainTab } = browser;
  /** session id -> what it is. Only these are ours. */
  const sessions = new Map([[browser.sessionId, { targetId: mainTab, type: 'page' }]]);
  const tabs = new Set([mainTab]);
  const quiet = (promise) => promise.catch(() => {});

  async function guard(sessionId) {
    await cdp.send('Fetch.enable', { patterns: PAGE_LOADS }, sessionId);
    await cdp.send('Target.setAutoAttach', HOLD_NEW, sessionId);
  }
  const release = (sessionId) => quiet(cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId));

  async function attached({ sessionId: parent, params }) {
    const { sessionId, targetInfo, waitingForDebugger } = params;
    const nested = Boolean(parent) && sessions.has(parent);
    const ours = nested || (targetInfo.type === 'page' && tabs.has(targetInfo.openerId));
    if (!ours) {
      if (ownBrowser && targetInfo.type === 'page' && waitingForDebugger) {
        onBlocked({ why: 'new-tab', host: '' });
        await quiet(cdp.send('Target.closeTarget', { targetId: targetInfo.targetId }));
        return;
      }
      await release(sessionId);
      await quiet(cdp.send('Target.detachFromTarget', { sessionId }));
      return;
    }
    if (targetInfo.type !== 'page' && targetInfo.type !== 'iframe') {
      await release(sessionId); // a worker: it loads no pages
      return;
    }
    sessions.set(sessionId, { targetId: targetInfo.targetId, type: targetInfo.type });
    if (targetInfo.type === 'page' && !nested) tabs.add(targetInfo.targetId);
    try {
      await guard(sessionId);
    } catch {
      // Not fenced, so never released: it stays held, and a tab is closed.
      if (targetInfo.type === 'page') await quiet(cdp.send('Target.closeTarget', { targetId: targetInfo.targetId }));
      return;
    }
    await release(sessionId);
    // A new tab opens in front of the one being shown, which then stops taking
    // clicks and sending pictures, and the viewer is left with a dead window.
    if (tabs.has(targetInfo.targetId)) await quiet(cdp.send('Page.bringToFront', {}, browser.sessionId));
  }

  async function paused({ sessionId, params }) {
    const session = sessions.get(sessionId);
    if (!session) return;
    const { requestId } = params;
    const mainFrame = session.type === 'page' && params.frameId === session.targetId;
    const refused = check(params.request.url, { mainFrame });
    if (!refused) {
      await quiet(cdp.send('Fetch.continueRequest', { requestId }, sessionId));
      return;
    }
    onBlocked(refused);
    const shown = {
      requestId,
      responseCode: 403,
      responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'cache-control', value: 'no-store' }],
      body: Buffer.from(blockedPage(refused)).toString('base64'),
    };
    try {
      await cdp.send('Fetch.fulfillRequest', shown, sessionId);
    } catch {
      await quiet(cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId));
    }
  }

  cdp.on((msg) => {
    if (msg.method === 'Fetch.requestPaused') paused(msg);
    else if (msg.method === 'Target.attachedToTarget') attached(msg);
    else if (msg.method === 'Target.detachedFromTarget') sessions.delete(msg.params.sessionId);
  });

  // Nothing is loaded until both are in place; a failure here closes the window.
  await withTimeout(guard(browser.sessionId), timeoutMs, 'the window fence', signal);
  await withTimeout(cdp.send('Target.setAutoAttach', HOLD_NEW), timeoutMs, 'the new-tab fence', signal);

  return {
    /** Shut the tabs this window opened: in an attached Chrome they would outlive it, unfenced. */
    async close() {
      const extra = [...tabs].filter((id) => id !== mainTab);
      await Promise.all(extra.map((targetId) => quiet(withTimeout(cdp.send('Target.closeTarget', { targetId }), 3000, 'Target.closeTarget'))));
    },
  };
}

module.exports = { fenceTab };
