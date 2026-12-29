import React, { useEffect, useState } from 'react';
import { Popup } from 'semantic-ui-react';
import { ServerLoad as Load, serverLoad } from '@neo4j-arrows/api';

const EVERY = 30_000;

const STATES: Record<Load['state'], { label: string; color: string; message: (slowdown: number) => string }> = {
  free: { label: 'Fast', color: '#16a34a', message: () => 'The AI server is free: answers arrive at normal speed.' },
  busy: {
    label: 'Busy', color: '#b45309',
    message: (slowdown) => `The AI server is busy: answers can take about ${slowdown} times longer than usual.`,
  },
  overloaded: {
    label: 'Slow', color: '#dc2626',
    message: (slowdown) => `The AI server is overloaded: answers can take ${slowdown} times longer than usual, or more. Try again later if you can.`,
  },
  idle: { label: 'Standby', color: '#64748b', message: () => 'No model is loaded on the AI server: the first answer takes some more seconds.' },
  unavailable: { label: 'Offline', color: '#dc2626', message: () => 'The AI server does not answer. Intelligent operations may fail.' },
};

const point = (load: number, radius: number) => {
  const angle = Math.PI * (1 - load / 100);
  return `${18 + radius * Math.cos(angle)} ${18 - radius * Math.sin(angle)}`;
};
const arc = (from: number, to: number) => `M ${point(from, 14)} A 14 14 0 0 1 ${point(to, 14)}`;

/** A gauge of how busy the server of the models is, to know why an answer is slow. */
export const ServerLoad = ({ username }: { username?: string }) => {
  const [current, setCurrent] = useState<Load>();
  useEffect(() => {
    if (!username) return;
    let active = true;
    const update = () => {
      // Nobody is looking at a hidden page
      if (document.hidden) return;
      serverLoad(username, import.meta.env.VITE_SERVER_LOAD_ENDPOINT)
        .then((load) => active && setCurrent(load))
        // This tells nothing about the server of the models
        .catch(() => active && setCurrent(undefined));
    };
    update();
    const timer = window.setInterval(update, EVERY);
    document.addEventListener('visibilitychange', update);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [username]);

  if (!username || !current) return null;
  const { label, color, message } = STATES[current.state] ?? STATES.unavailable;
  const load = current.load ?? 0;
  const text = message(Math.round((current.slowdown ?? 1) * 10) / 10);
  return (
    <Popup
      position="bottom center"
      content={text}
      trigger={
        <span role="img" tabIndex={0} aria-label={text} data-server-load={current.state}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color, cursor: 'help' }}>
          <svg width="36" height="21" viewBox="0 0 36 21" aria-hidden="true" fill="none" strokeWidth="4"
            style={{ opacity: current.load === null || current.state === 'idle' ? 0.4 : 1 }}>
            {/* The limits between the states, as in server_load.py */}
            <path d={arc(0, 28)} stroke="#16a34a" />
            <path d={arc(30, 59)} stroke="#eab308" />
            <path d={arc(61, 100)} stroke="#dc2626" />
            <path d={`M 18 18 L ${point(load, 11)}`} stroke="#334155" strokeWidth="2" strokeLinecap="round" />
            <circle cx="18" cy="18" r="2" fill="#334155" />
          </svg>
          <span className="server-load-text" style={{ whiteSpace: 'nowrap' }}>
            <span style={{ color: '#64748b' }}>AI operations: </span>
            <strong>{label}</strong>
          </span>
        </span>
      }
    />
  );
};
