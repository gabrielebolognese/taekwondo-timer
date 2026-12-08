import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from '../Modal';
import { coach, freshMemory } from '../lib/coach';
import { tap } from '../lib/device';
import { useStored, useWakeLock } from '../lib/hooks';
import * as R from '../lib/run';
import { isCountdown, type Run, type Step } from '../lib/steps';
import { hush, voiceSupported } from '../lib/voice';

interface Props {
  run: Run;
  onChange: (run: Run) => void;
  onClose: () => void;
  renderFinish: (run: Run) => ReactNode;
}

/** "45" for timers under a minute, "1:30" otherwise. */
export function fmtTime(ms: number, totalSec = 60): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec < 60) return String(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function sizeClass(text: string): string {
  if (text.length <= 3) return 'big-xl';
  if (text.length <= 5) return 'big-l';
  if (text.length <= 9) return 'big-m';
  return 'big-s';
}

const canFullscreen = () => !!document.fullscreenEnabled;

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen().catch(() => {});
}

function describe(s: Step): string {
  const value = s.big ?? (s.lines ? s.lines.join(', ') : s.sec ? fmtTime(s.sec * 1000, s.sec) + (s.sec < 60 ? ' s' : '') : '');
  return [s.label, [value, s.unit].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}

export function Runner({ run, onChange, onClose, renderFinish }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [listOpen, setListOpen] = useState(false);
  const runRef = useRef(run);
  const onChangeRef = useRef(onChange);
  const coachRef = useRef(freshMemory());
  const [voice, setVoice] = useStored<boolean>('voiceOn', true);
  const [full, setFull] = useState(() => !!document.fullscreenElement);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  runRef.current = run;
  onChangeRef.current = onChange;
  useWakeLock(!run.finished);

  const commit = (r: Run) => {
    runRef.current = r;
    onChangeRef.current(r);
  };
  const act = (f: (r: Run, t: number) => Run) => commit(f(runRef.current, Date.now()));

  useEffect(() => {
    coachRef.current = freshMemory();
    const loop = () => {
      const t = Date.now();
      const { run: r, ended } = R.tick(runRef.current, t);
      // Timers that ran out while the app was in the background move on without a sound.
      const quiet = ended.length > 0 && t - ended[ended.length - 1] > 1500;
      if (r !== runRef.current) commit(r);
      coach(r, t, coachRef.current, quiet);
      setNow(t);
    };
    loop();
    const id = window.setInterval(loop, 100);
    document.addEventListener('visibilitychange', loop);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', loop);
      hush();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    const onFull = () => setFull(!!document.fullscreenElement);
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
      // Full screen is for the session; the rest of the app goes back to a normal window.
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const toggleVoice = () => {
    if (voice) hush();
    setVoice(!voice);
  };

  if (run.finished) {
    keyRef.current = () => {};
    return <div className="runner finish">{renderFinish(run)}</div>;
  }

  const step = run.steps[run.idx];
  const ex = run.exercises[step.ex];
  const timer = run.timer;
  const running = !!timer && 'endsAt' in timer;
  const paused = !!timer && 'left' in timer;
  const leftMs = timer ? ('endsAt' in timer ? Math.max(0, timer.endsAt - now) : timer.left) : (step.sec ?? 0) * 1000;
  const timed = R.isTimed(step);
  const isRest = isCountdown(step);
  const cd = isRest ? step.cd ?? 'rest' : null;
  const canDrop = run.kind === 'session' && !ex.warmup && !isRest;
  let nextIdx = run.idx + 1;
  while (isCountdown(run.steps[nextIdx])) nextIdx++;
  const upcoming = run.steps[nextIdx] as Step | undefined;

  let label = step.label;
  let big = step.big ?? '';
  let unit = step.unit;
  let detail = step.detail;
  if (step.mode === 'timer' || isRest) big = fmtTime(leftMs, step.sec);
  if (step.mode === 'emom') {
    const total = step.sec! * 1000;
    const minutes = Math.round(step.sec! / 60);
    const elapsed = total - leftMs;
    const minute = Math.min(Math.floor(elapsed / 60000), minutes - 1);
    big = String(Math.ceil((60000 - (elapsed % 60000)) / 1000));
    label = `Minute ${minute + 1} of ${minutes}`;
    unit = step.cues ? step.cues[minute % step.cues.length] : undefined;
    detail = `${step.perMinute} per minute · ${fmtTime(leftMs, step.sec)} left`;
  }

  const nextEx = run.exercises[step.ex + 1];
  let preview: ReactNode = null;
  if (isRest && upcoming) {
    preview = (
      <>
        <span className="eyebrow">Up next</span>
        <b>{run.exercises[upcoming.ex].name}</b>
        <span>{describe(upcoming)}</span>
      </>
    );
  } else if (nextEx) {
    preview = (
      <>
        <span className="eyebrow">Next exercise</span>
        <b>{nextEx.name}</b>
        <span>{nextEx.summary}</span>
      </>
    );
  } else {
    preview = <span className="eyebrow">Last exercise</span>;
  }

  const toggleTimer = () => act(running ? R.pause : R.startOrResume);
  const doneCount = run.steps.length ? run.idx / run.steps.length : 0;
  const goBack = () => commit(R.back(runRef.current));

  // What Space does, and the keys listed beside the controls on a computer.
  const primaryLabel = step.mode === 'tap' ? step.done ?? 'Done'
    : isRest ? (cd === 'rest' ? 'Skip rest' : 'Start now')
    : step.mode === 'count' ? null
    : running ? 'Pause' : paused ? 'Resume' : 'Start';
  const primary = step.mode === 'tap' || isRest ? () => act(R.next) : step.mode === 'count' ? null : toggleTimer;
  const hints: [string, string][] = [];
  if (primaryLabel) hints.push([step.mode === 'tap' || isRest ? 'Space / →' : 'Space', primaryLabel]);
  if (step.mode === 'count') hints.push(['Y', step.count!.yes], ['N', step.count!.no]);
  if (step.mode === 'timer' || step.mode === 'emom' || step.mode === 'count') hints.push(['→', 'Skip']);
  if (isRest) hints.push(['+', 'Add 15 s']);
  if (run.history.length) hints.push(['←', 'Back']);
  if (voiceSupported()) hints.push(['M', voice ? 'Mute voice' : 'Voice on']);
  if (canFullscreen()) hints.push(['F', full ? 'Exit full screen' : 'Full screen']);

  keyRef.current = (e) => {
    if (listOpen || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el?.closest('input, textarea, select')) return;
    // A button reached with Tab keeps its own Space; after a mouse click Space means the main action.
    const tabbedTo = el instanceof HTMLButtonElement && el.matches(':focus-visible');
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (key === ' ' && primary && !tabbedTo) primary();
    else if (key === 'ArrowRight') act(R.next);
    else if ((key === 'ArrowLeft' || key === 'Backspace') && run.history.length) goBack();
    else if ((key === '+' || key === '=') && isRest) act((r) => R.addTime(r, 15000));
    else if (key === 'y' && step.mode === 'count') act((r, t) => R.answer(r, true, t));
    else if (key === 'n' && step.mode === 'count') act((r, t) => R.answer(r, false, t));
    else if (key === 'm' && voiceSupported()) toggleVoice();
    else if (key === 'f' && canFullscreen()) toggleFullscreen();
    else handled = false;
    if (!handled) return;
    e.preventDefault();
    // Otherwise the button clicked last would also react to the key.
    if (!tabbedTo && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const pickExercise = (i: number) => act((r, t) => R.jumpToExercise(r, i, t));
  const finishLabel = run.kind === 'session' ? 'Finish session now' : 'Finish set now';

  return (
    <div className={`runner${isRest ? ' resting' : ''}`}>
      <div className="runner-main">
        <header className="runner-top">
          <button className="icon-btn" onClick={onClose} aria-label="Close and keep progress">✕</button>
          <div className="runner-count">
            {ex.warmup && <span className="chip">Warm-up</span>}
            {run.kind === 'gtg' && <span className="chip">GTG</span>}
            <span>{step.ex + 1} / {run.exercises.length}</span>
          </div>
          <div className="runner-actions">
            {voiceSupported() && (
              <button
                className={`icon-btn voice-btn${voice ? ' on' : ''}`}
                aria-label={voice ? `Voice on, ${tap} to mute` : `Voice off, ${tap} to turn on`}
                aria-pressed={voice}
                title={voice ? 'Mute voice (M)' : 'Voice on (M)'}
                onClick={toggleVoice}
              >
                <SpeakerIcon on={voice} />
              </button>
            )}
            {canFullscreen() && (
              <button
                className="icon-btn voice-btn desk-only"
                aria-label={full ? 'Exit full screen' : 'Full screen'}
                title={full ? 'Exit full screen (F)' : 'Full screen (F)'}
                onClick={toggleFullscreen}
              >
                <FullscreenIcon exit={full} />
              </button>
            )}
            <button className="icon-btn text mobile-only" onClick={() => setListOpen(true)}>List</button>
          </div>
        </header>
        <div className="progress"><div style={{ width: `${doneCount * 100}%` }} /></div>

        <h1 className="ex-name">{cd === 'switch' ? 'Switch sides' : cd === 'ready' ? 'Get ready' : cd ? 'Rest' : ex.name}</h1>

        <main
          className={`stage${timed ? ' tappable' : ''}`}
          onClick={timed && !isRest ? toggleTimer : undefined}
        >
          {!isRest && <div className="step-label">{label}</div>}
          {step.lines ? (
            <ol className="lines">{step.lines.map((l) => <li key={l}>{l}</li>)}</ol>
          ) : (
            <div className={`big ${sizeClass(big)}${paused ? ' paused' : ''}`}>{big}</div>
          )}
          {isRest
            ? <div className="unit">{cd === 'switch' && upcoming ? upcoming.label : upcoming ? run.exercises[upcoming.ex].name : ex.name}</div>
            : unit && <div className="unit">{unit}</div>}
          {!isRest && detail && <div className="detail">{detail}</div>}
          {paused && <div className="detail">Paused</div>}
          {step.mode === 'count' && (
            <div className="detail">
              {step.count!.yes} so far: {R.counts(run)[step.count!.field] ?? 0}
            </div>
          )}
        </main>

        <div className="preview">{preview}</div>
      </div>

      <div className="runner-side">
        <div className="side-head desk-only">
          <span className="eyebrow">{run.kind === 'gtg' ? 'GTG set' : 'Session'}</span>
          <b>{run.title}</b>
        </div>
        <ExerciseList run={run} follow className="side-list desk-only" onPick={pickExercise} />
        <button className="link-btn finish-now desk-only" onClick={() => act(R.finishNow)}>{finishLabel}</button>

        <div className="secondary-row">
          <button className="ghost" onClick={goBack} disabled={!run.history.length}>Back</button>
          {isRest && <button className="ghost" onClick={() => act((r) => R.addTime(r, 15000))}>+15 s</button>}
          {(step.mode === 'timer' || step.mode === 'emom' || step.mode === 'count') && (
            <button className="ghost" onClick={() => act(R.next)}>Skip</button>
          )}
          {canDrop && <button className="ghost warn" onClick={() => act(R.dropExercise)}>Output dropped</button>}
        </div>

        <div className="dock runner-dock">
          {step.mode === 'tap' && <button className="primary" onClick={() => act(R.next)}>{step.done ?? 'Done'}</button>}
          {(step.mode === 'timer' || step.mode === 'emom') && (
            <button className={`primary${running ? ' muted-btn' : ''}`} onClick={toggleTimer}>
              {running ? 'Pause' : paused ? 'Resume' : 'Start'}
            </button>
          )}
          {isRest && <button className="primary rest-btn" onClick={() => act(R.next)}>{cd === 'rest' ? 'Skip rest' : 'Start now'}</button>}
          {step.mode === 'count' && (
            <div className="split">
              <button className="primary muted-btn" onClick={() => act((r, t) => R.answer(r, false, t))}>{step.count!.no}</button>
              <button className="primary" onClick={() => act((r, t) => R.answer(r, true, t))}>{step.count!.yes}</button>
            </div>
          )}
        </div>

        <ul className="key-hints desk-only" aria-label="Keyboard shortcuts">
          {hints.map(([k, label]) => <li key={k}><kbd>{k}</kbd>{label}</li>)}
        </ul>
      </div>

      {listOpen && (
        <Modal onClose={() => setListOpen(false)} labelledBy="list-title">
          <div className="sheet-head">
            <b id="list-title">{run.title}</b>
            <button className="icon-btn text" onClick={() => setListOpen(false)}>Close</button>
          </div>
          <ExerciseList run={run} onPick={(i) => { pickExercise(i); setListOpen(false); }} />
          <button className="secondary" onClick={() => { act(R.finishNow); setListOpen(false); }}>{finishLabel}</button>
        </Modal>
      )}
    </div>
  );
}

interface ListProps {
  run: Run;
  onPick: (exercise: number) => void;
  /** Keep the current exercise scrolled into view (the always visible list on a computer). */
  follow?: boolean;
  className?: string;
}

function ExerciseList({ run, onPick, follow, className }: ListProps) {
  const ref = useRef<HTMLUListElement>(null);
  const current = run.steps[run.idx]?.ex;
  useEffect(() => {
    const list = ref.current;
    const row = list?.querySelector<HTMLElement>('.ex-row.current');
    if (!follow || !list || !row || !list.clientHeight) return;
    list.scrollTo({ top: row.offsetTop - list.clientHeight / 3, behavior: 'smooth' });
  }, [current, follow]);
  return (
    <ul className={`ex-list${className ? ` ${className}` : ''}`} ref={ref}>
      {run.exercises.map((e, i) => {
        const state = run.dropped.includes(i) ? 'dropped' : i === current ? 'current' : R.lastStepOf(run, i) < run.idx ? 'done' : '';
        return (
          <li key={i}>
            <button className={`ex-row ${state}`} onClick={() => onPick(i)}>
              <span className="ex-row-name">{e.warmup ? `Warm-up: ${e.name}` : e.name}</span>
              <span className="ex-row-do">{state === 'dropped' ? 'Output dropped' : state === 'done' ? 'Done' : e.summary}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function FullscreenIcon({ exit }: { exit: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {exit
        ? <path d="M9 3.5V9H3.5M15 3.5V9h5.5M9 20.5V15H3.5M15 20.5V15h5.5" />
        : <path d="M3.5 9V3.5H9M20.5 9V3.5H15M3.5 15v5.5H9M20.5 15v5.5H15" />}
    </svg>
  );
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4z" />
      {on ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /> : <path d="m16 9 6 6M22 9l-6 6" />}
    </svg>
  );
}
