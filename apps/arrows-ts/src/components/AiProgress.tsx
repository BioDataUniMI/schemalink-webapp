import React, { useEffect, useRef, useState } from 'react';
import { isLate, recordWait, usualWait, waitProgress } from '../utils/waitingTime';

interface Props {
  // The kind of request, to know how long it usually takes
  kind: string;
  children?: React.ReactNode;
}

/** Shows that the AI is working on a request. Render it with a key for each request, only while waiting for the answer. */
export const AiProgress = ({ kind, children = 'The AI is working on your request…' }: Props) => {
  const [usual] = useState(() => usualWait(kind));
  const [seconds, setSeconds] = useState(0);
  const started = useRef(0);

  useEffect(() => {
    started.current = Date.now();
    const elapsed = () => (Date.now() - started.current) / 1000;
    const timer = window.setInterval(() => setSeconds(elapsed()), 250);
    return () => {
      window.clearInterval(timer);
      // A request that ends at once was refused
      if (elapsed() > 1) recordWait(kind, elapsed());
    };
  }, [kind]);

  const percent = Math.round(waitProgress(seconds, usual) * 100);
  const late = isLate(seconds, usual);
  return (
    <div data-ai-progress style={{ margin: '10px 0', fontSize: 13 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 5 }}>
        <span role="status" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{children}</span>
        <span aria-hidden="true" style={{ color: '#64748b', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {Math.floor(seconds)} s{usual ? ` · usually ${Math.max(1, Math.round(usual))} s` : ''}
        </span>
      </div>
      <div role="progressbar" aria-label="Waiting for the AI" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        style={{ height: 6, borderRadius: 3, background: '#e2e8f0', overflow: 'hidden' }}>
        <div style={{ width: `${percent}%`, height: '100%', borderRadius: 3, background: '#2185d0', transition: 'width 0.3s linear' }} />
      </div>
      {late && <div role="status" style={{ color: '#92400e', marginTop: 5 }}>It is taking longer than usual, but the request is still running. The server may be busy.</div>}
    </div>
  );
};
