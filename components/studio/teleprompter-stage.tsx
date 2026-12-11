import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  GUIDE_FRACTION,
  LIMITS,
  advance,
  clockText,
  countWords,
  nudge,
  readSeconds,
  rescale,
  type TeleprompterSettings,
} from './teleprompter-settings';

/**
 * Teleprompter — the full-screen view the script is read from (SC-982).
 *
 * It covers the whole window (a portal on <body>, so nothing in the admin app
 * can clip it) and opens STOPPED: pressing Start on the setup screen and
 * walking to the camera are two different moments, so the text waits for
 * Space, a tap or a click, then counts down.
 *
 * THE TEXT IS MOVED WITH A TRANSFORM, NOT BY SCROLLING. A scrolled box moves
 * in whole pixels, and at a slow reading speed that is one pixel every other
 * frame — a visible shudder in large type. A transform is placed between
 * pixels, so the crawl is smooth. The price is that wheel, drag and the keys
 * are handled here by hand, which is also what lets them work the same while
 * the text is moving.
 *
 * WHERE THE TEXT IS lives in a ref and is written straight to the element on
 * every frame; React hears about it four times a second, for the clock only.
 * Re-rendering sixty times a second to move one box would be the shudder
 * again by another route.
 *
 * THE READING LINE marks the line to read, with a marker at each edge of the
 * screen and only a faint rule between them: a solid line through the words
 * being read would be the one thing on the glass in the way of reading them.
 *
 * MIRROR AND FLIP turn the reading area only. The controls stay readable —
 * the person at the keyboard is not looking through the glass.
 */

type Phase = 'ready' | 'counting' | 'playing' | 'paused' | 'ended';

type Props = {
  title: string;
  text: string;
  settings: TeleprompterSettings;
  onSettings: (next: TeleprompterSettings) => void;
  onClose: () => void;
};

/** How long the pointer rests before the controls get out of the way. */
const IDLE_MS = 2500;
/** A press that travels less than this is a tap (start / pause), not a drag. */
const TAP_SLOP_PX = 6;

type WakeLock = { release: () => Promise<void> };

function fullscreenElement(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return doc.fullscreenElement || doc.webkitFullscreenElement || null;
}

export default function TeleprompterStage({ title, text, settings, onSettings, onClose }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const pos = useRef(0);
  const height = useRef(0);
  const drag = useRef<{ y: number; moved: number } | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [phase, setPhase] = useState<Phase>('ready');
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const [count, setCount] = useState(0);
  const [done, setDone] = useState(0);
  const [idle, setIdle] = useState(false);
  const [stir, setStir] = useState(0);
  const [full, setFull] = useState(false);

  const words = useMemo(() => countWords(text), [text]);
  const totalSeconds = readSeconds(words, settings.wpm);

  const paint = useCallback(() => {
    const view = viewRef.current;
    const block = textRef.current;
    if (!view || !block) return;
    const guideY = view.clientHeight * GUIDE_FRACTION;
    // The reading line runs through the MIDDLE of the line being read, so the
    // text sits half a line higher than "its top edge on the line".
    const s = settingsRef.current;
    const halfLine = (s.fontPx * s.lineHeight) / 2;
    block.style.transform = `translate3d(0, ${(guideY - halfLine - pos.current).toFixed(2)}px, 0)`;
  }, []);

  const report = useCallback(() => {
    setDone(height.current > 0 ? pos.current / height.current : 0);
  }, []);

  const measure = useCallback(() => {
    const block = textRef.current;
    if (!block) return;
    const next = block.offsetHeight;
    pos.current = rescale(pos.current, height.current, next);
    height.current = next;
    paint();
  }, [paint]);

  // Bigger type, a narrower column or a turned screen all change the text's
  // height; `rescale` keeps the same line under the reading line.
  useLayoutEffect(measure, [measure, text, settings.fontPx, settings.lineHeight, settings.widthPct, settings.align]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watcher = new ResizeObserver(() => measure());
    if (viewRef.current) watcher.observe(viewRef.current);
    if (textRef.current) watcher.observe(textRef.current);
    return () => watcher.disconnect();
  }, [measure]);

  const moveTo = useCallback(
    (next: number) => {
      const ceiling = Math.max(height.current, 0);
      pos.current = Math.min(Math.max(next, 0), ceiling);
      paint();
      report();
      // Stepping back from the end is "paused part-way", not "finished".
      if (phaseRef.current === 'ended' && pos.current < ceiling) setPhase('paused');
    },
    [paint, report],
  );

  const moveBy = useCallback((delta: number) => moveTo(pos.current + delta), [moveTo]);

  const start = useCallback(() => {
    const wait = settingsRef.current.countdownS;
    if (pos.current <= 0 && wait > 0) {
      setCount(wait);
      setPhase('counting');
    } else {
      setPhase('playing');
    }
  }, []);

  const toggle = useCallback(() => {
    const now = phaseRef.current;
    if (now === 'playing' || now === 'counting') {
      setPhase('paused');
    } else if (now === 'ended') {
      pos.current = 0;
      paint();
      report();
      start();
    } else {
      start();
    }
  }, [paint, report, start]);

  const restart = useCallback(() => {
    pos.current = 0;
    paint();
    report();
    setPhase('ready');
  }, [paint, report]);

  // The countdown: one number a second, then go.
  useEffect(() => {
    if (phase !== 'counting') return undefined;
    if (count <= 0) {
      setPhase('playing');
      return undefined;
    }
    const timer = window.setTimeout(() => setCount((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [phase, count]);

  // The crawl.
  useEffect(() => {
    if (phase !== 'playing') return undefined;
    let frame = 0;
    let last = 0;
    let lastReport = 0;
    const tick = (now: number) => {
      // A tab left in the background returns with one enormous gap; cap it, or
      // the text would leap forward by however long he was away.
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      const step = advance({
        pos: pos.current,
        height: height.current,
        words,
        wpm: settingsRef.current.wpm,
        dt,
      });
      pos.current = step.pos;
      paint();
      if (step.ended) {
        report();
        setPhase('ended');
        return;
      }
      if (now - lastReport > 250) {
        lastReport = now;
        report();
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [phase, words, paint, report]);

  // The controls fade out while the text is moving and nothing has been
  // touched, and come back at the first movement.
  const wake = useCallback(() => {
    setIdle(false);
    setStir((n) => n + 1);
  }, []);

  useEffect(() => {
    if (phase !== 'playing') {
      setIdle(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [phase, stir]);

  const toggleFullscreen = useCallback(() => {
    const stage = stageRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => void })
      | null;
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    if (fullscreenElement()) {
      if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => undefined);
      else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
      return;
    }
    if (!stage) return;
    if (stage.requestFullscreen) void stage.requestFullscreen().catch(() => undefined);
    else if (stage.webkitRequestFullscreen) stage.webkitRequestFullscreen();
  }, []);

  useEffect(() => {
    const sync = () => setFull(Boolean(fullscreenElement()));
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const close = useCallback(() => {
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    if (fullscreenElement()) {
      if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => undefined);
      else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
    }
    onClose();
  }, [onClose]);

  // While it is open: the page behind does not scroll, the keyboard belongs to
  // the prompter, and the screen is asked to stay awake — a tablet that dims
  // two minutes into a five-minute read is the one failure nobody can recover
  // from on camera.
  useEffect(() => {
    const before = document.body.style.overflow;
    const hadFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    stageRef.current?.focus();

    let lock: WakeLock | null = null;
    let closed = false;
    const keepAwake = () => {
      const nav = navigator as Navigator & { wakeLock?: { request: (kind: 'screen') => Promise<WakeLock> } };
      if (!nav.wakeLock || document.visibilityState !== 'visible') return;
      nav.wakeLock
        .request('screen')
        .then((held) => {
          if (closed) void held.release().catch(() => undefined);
          else lock = held;
        })
        .catch(() => undefined);
    };
    keepAwake();
    // The browser drops the lock whenever the tab is hidden; take it again.
    document.addEventListener('visibilitychange', keepAwake);

    return () => {
      closed = true;
      document.body.style.overflow = before;
      document.removeEventListener('visibilitychange', keepAwake);
      if (lock) void lock.release().catch(() => undefined);
      if (hadFocus && typeof hadFocus.focus === 'function') hadFocus.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const s = settingsRef.current;
      const screenful = viewRef.current ? viewRef.current.clientHeight : 0;
      let handled = true;
      switch (event.key) {
        case ' ':
        case 'Spacebar':
        case 'k':
        case 'K':
          toggle();
          break;
        case 'ArrowUp':
          onSettings(nudge(s, 'wpm', 1));
          break;
        case 'ArrowDown':
          onSettings(nudge(s, 'wpm', -1));
          break;
        case 'ArrowLeft':
          moveBy(-screenful * 0.25);
          break;
        case 'ArrowRight':
          moveBy(screenful * 0.25);
          break;
        case 'PageUp':
          moveBy(-screenful * 0.8);
          break;
        case 'PageDown':
          moveBy(screenful * 0.8);
          break;
        case 'Home':
        case 'r':
        case 'R':
          restart();
          break;
        case 'End':
          moveTo(height.current);
          break;
        case '=':
        case '+':
          onSettings(nudge(s, 'fontPx', 1));
          break;
        case '-':
        case '_':
          onSettings(nudge(s, 'fontPx', -1));
          break;
        case 'm':
        case 'M':
          onSettings({ ...s, mirror: !s.mirror });
          break;
        case 'v':
        case 'V':
          onSettings({ ...s, flip: !s.flip });
          break;
        case 'g':
        case 'G':
          onSettings({ ...s, guide: !s.guide });
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
        case 'Escape':
          close();
          break;
        default:
          handled = false;
      }
      if (handled) {
        // Space on a focused button would press it as well, and the admin app
        // underneath has key handlers of its own.
        event.preventDefault();
        event.stopPropagation();
        wake();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, moveBy, moveTo, onSettings, restart, toggle, toggleFullscreen, wake]);

  // A bar button keeps the keyboard focus after a click, and Space would then
  // press it a second time. Hand the focus back to the stage every time.
  const press = (action: () => void) => () => {
    action();
    wake();
    stageRef.current?.focus();
  };

  // Upside down, "drag the text up" is a drag DOWN the glass.
  const hand = settings.flip ? -1 : 1;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return;
    drag.current = { y: event.clientY, moved: 0 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    wake();
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    wake();
    const held = drag.current;
    if (!held) return;
    const dy = event.clientY - held.y;
    held.y = event.clientY;
    held.moved += Math.abs(dy);
    if (held.moved > TAP_SLOP_PX) moveBy(-dy * hand);
  };
  const onPointerUp = () => {
    const held = drag.current;
    drag.current = null;
    if (held && held.moved <= TAP_SLOP_PX) toggle();
  };
  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    wake();
    moveBy(event.deltaY * hand);
  };

  const moving = phase === 'playing';
  const turn = `scale(${settings.mirror ? -1 : 1}, ${settings.flip ? -1 : 1})`;
  const hint =
    phase === 'ready'
      ? 'Press Space, or tap, to start'
      : phase === 'paused'
        ? 'Paused. Press Space, or tap, to carry on'
        : phase === 'ended'
          ? 'End of the script. Space starts again from the top; Esc closes'
          : '';

  const stage = (
    <div
      ref={stageRef}
      className={`studio-prompter-stage${idle ? ' is-idle' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={title ? `Teleprompter: ${title}` : 'Teleprompter'}
      tabIndex={-1}
      data-testid="studio-prompter-stage"
      data-phase={phase}
      onPointerMove={idle ? wake : undefined}
    >
      <div
        ref={viewRef}
        className="studio-prompter-view"
        style={{ transform: turn }}
        data-testid="studio-prompter-view"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onWheel={onWheel}
      >
        {settings.guide ? (
          <div
            className="studio-prompter-guide"
            style={{ top: `${GUIDE_FRACTION * 100}%` }}
            aria-hidden="true"
            data-testid="studio-prompter-guide"
          />
        ) : null}
        <div
          ref={textRef}
          className="studio-prompter-text"
          style={{
            width: `${settings.widthPct}%`,
            fontSize: `${settings.fontPx}px`,
            lineHeight: settings.lineHeight,
            textAlign: settings.align,
          }}
          data-testid="studio-prompter-text"
        >
          {text}
        </div>
      </div>

      {phase === 'counting' ? (
        <div className="studio-prompter-count" aria-live="assertive" data-testid="studio-prompter-count">
          {count}
        </div>
      ) : null}
      {hint ? (
        <p className="studio-prompter-hint" role="status" data-testid="studio-prompter-hint">
          {hint}
        </p>
      ) : null}

      <div className="studio-prompter-bar" data-testid="studio-prompter-bar">
        <div className="studio-prompter-group">
          <button
            type="button"
            className="studio-prompter-btn studio-prompter-btn--main"
            data-testid="studio-prompter-toggle"
            aria-pressed={moving}
            onClick={press(toggle)}
          >
            {moving || phase === 'counting' ? 'Pause' : phase === 'ended' ? 'Start Again' : 'Start'}
          </button>
          <button type="button" className="studio-prompter-btn" data-testid="studio-prompter-top" onClick={press(restart)}>
            To Top
          </button>
          <button
            type="button"
            className="studio-prompter-btn"
            aria-label="Back a few lines"
            data-testid="studio-prompter-back"
            onClick={press(() => moveBy(-(viewRef.current?.clientHeight || 0) * 0.25))}
          >
            Back
          </button>
          <button
            type="button"
            className="studio-prompter-btn"
            aria-label="Forward a few lines"
            data-testid="studio-prompter-forward"
            onClick={press(() => moveBy((viewRef.current?.clientHeight || 0) * 0.25))}
          >
            Forward
          </button>
        </div>

        <div className="studio-prompter-group" role="group" aria-label="Speed">
          <span className="studio-prompter-label">Speed</span>
          <button
            type="button"
            className="studio-prompter-btn studio-prompter-btn--step"
            aria-label="Slower"
            data-testid="studio-prompter-slower"
            disabled={settings.wpm <= LIMITS.wpm.min}
            onClick={press(() => onSettings(nudge(settings, 'wpm', -1)))}
          >
            −
          </button>
          <span className="studio-prompter-value" data-testid="studio-prompter-wpm">{`${settings.wpm} words a minute`}</span>
          <button
            type="button"
            className="studio-prompter-btn studio-prompter-btn--step"
            aria-label="Faster"
            data-testid="studio-prompter-faster"
            disabled={settings.wpm >= LIMITS.wpm.max}
            onClick={press(() => onSettings(nudge(settings, 'wpm', 1)))}
          >
            +
          </button>
        </div>

        <div className="studio-prompter-group" role="group" aria-label="Text size">
          <span className="studio-prompter-label">Size</span>
          <button
            type="button"
            className="studio-prompter-btn studio-prompter-btn--step"
            aria-label="Smaller text"
            data-testid="studio-prompter-smaller"
            disabled={settings.fontPx <= LIMITS.fontPx.min}
            onClick={press(() => onSettings(nudge(settings, 'fontPx', -1)))}
          >
            −
          </button>
          <span className="studio-prompter-value" data-testid="studio-prompter-size">{settings.fontPx}</span>
          <button
            type="button"
            className="studio-prompter-btn studio-prompter-btn--step"
            aria-label="Bigger text"
            data-testid="studio-prompter-bigger"
            disabled={settings.fontPx >= LIMITS.fontPx.max}
            onClick={press(() => onSettings(nudge(settings, 'fontPx', 1)))}
          >
            +
          </button>
        </div>

        <div className="studio-prompter-group">
          <button
            type="button"
            className="studio-prompter-btn"
            aria-pressed={settings.mirror}
            data-testid="studio-prompter-mirror"
            onClick={press(() => onSettings({ ...settings, mirror: !settings.mirror }))}
          >
            Mirror
          </button>
          <button
            type="button"
            className="studio-prompter-btn"
            aria-pressed={settings.flip}
            data-testid="studio-prompter-flip"
            onClick={press(() => onSettings({ ...settings, flip: !settings.flip }))}
          >
            Upside Down
          </button>
          <button
            type="button"
            className="studio-prompter-btn"
            aria-pressed={settings.guide}
            data-testid="studio-prompter-guide-toggle"
            onClick={press(() => onSettings({ ...settings, guide: !settings.guide }))}
          >
            Reading Line
          </button>
          <button
            type="button"
            className="studio-prompter-btn"
            aria-pressed={full}
            data-testid="studio-prompter-fullscreen"
            onClick={press(toggleFullscreen)}
          >
            Full Screen
          </button>
        </div>

        <div className="studio-prompter-group studio-prompter-group--end">
          <span className="studio-prompter-clock" data-testid="studio-prompter-clock">
            {`${clockText(done * totalSeconds)} of ${clockText(totalSeconds)}`}
          </span>
          <button type="button" className="studio-prompter-btn" data-testid="studio-prompter-close" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(stage, document.body);
}
