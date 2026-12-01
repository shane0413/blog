import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { FaRedo } from 'react-icons/fa';
import { homeQuotes } from '../config/homeQuotes';

const SWITCH_MS = 180;
const AUTO_MS = 9000;
const TICK_MS = 100;

function randomIndex(current: number): number {
  if (homeQuotes.length <= 1) return 0;
  let next = current;
  while (next === current) {
    next = Math.floor(Math.random() * homeQuotes.length);
  }
  return next;
}

export default function QuoteShuffle() {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * homeQuotes.length));
  const [visible, setVisible] = useState(true);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [remaining, setRemaining] = useState(AUTO_MS);
  const switchTimer = useRef(0);

  const next = useCallback(() => {
    setVisible(false);
    window.clearTimeout(switchTimer.current);
    switchTimer.current = window.setTimeout(() => {
      setIndex((current) => randomIndex(current));
      setVisible(true);
      setRemaining(AUTO_MS);
    }, SWITCH_MS);
  }, []);

  useEffect(() => {
    setReduced(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);

  useEffect(() => {
    if (paused || reduced) return;
    const timer = window.setInterval(() => {
      setRemaining((current) => Math.max(0, current - TICK_MS));
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [paused, reduced, index]);

  useEffect(() => {
    if (remaining > 0 || paused || reduced) return;
    next();
  }, [remaining, paused, reduced, next]);

  useEffect(() => () => window.clearTimeout(switchTimer.current), []);

  const seconds = Math.ceil(remaining / 1000);
  const progress = remaining / AUTO_MS;

  return (
    <div
      className={`quote-feature ${visible ? 'is-visible' : ''}`}
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <p>{homeQuotes[index]}</p>
      <div className="quote-foot">
        <span className="quote-caption">
          {paused ? '已暂停 · 移开鼠标继续' : reduced ? '手动切换模式' : '随机摘录 · 自动切换'}
        </span>
        <div className="quote-controls">
          <span
            className="quote-timer"
            style={{ '--quote-progress': `${progress * 360}deg` } as CSSProperties}
            aria-hidden="true"
          >
            <span>{seconds}</span>
          </span>
          <button
            className="quote-refresh"
            type="button"
            onClick={next}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            换一句 <FaRedo aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
