import React from 'react';
import { Button } from 'semantic-ui-react';
import { Decision, SchemaMemory } from '../utils/schemaMemory';

const OUTCOMES: Record<Decision['outcome'], { label: string; undo: string }> = {
  accepted: { label: 'Applied', undo: 'Forget this decision. The schema does not change.' },
  rejected: { label: 'Rejected', undo: 'Forget this decision, so that a plan can propose it again' },
  ignored: { label: 'Ignored', undo: 'Forget this decision, so that the problem is reported again' },
};

/** What the user decided before, which can be changed. */
export const PastDecisions = ({ memory: { decisions, error, undo }, outcomes, title }: {
  memory: SchemaMemory;
  outcomes: Decision['outcome'][];
  title: string;
}) => {
  const shown = decisions.filter(({ outcome }) => outcomes.includes(outcome));
  if (!shown.length) return null;
  return (
    <details style={{ borderTop: '1px solid #e6e8eb', padding: '10px 0' }}>
      <summary style={{ cursor: 'pointer' }}>{title} ({shown.length})</summary>
      {error && <p role="alert" style={{ margin: '8px 0 0', color: '#b45309' }}>{error}</p>}
      <ul aria-label={title} style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
        {shown.map(({ problem, subject, message, outcome, reason, date }) => (
          <li key={problem} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid #e6e8eb' }}>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>{subject}</strong>
              <div>{message}</div>
              <small style={{ color: '#64748b' }}>
                {OUTCOMES[outcome].label} on {new Date(date).toLocaleDateString()}{reason ? `: ${reason}` : ''}
              </small>
            </div>
            <Button size="mini" basic content="Undo" style={{ margin: 0 }} title={OUTCOMES[outcome].undo} onClick={() => undo(problem)} />
          </li>
        ))}
      </ul>
    </details>
  );
};
