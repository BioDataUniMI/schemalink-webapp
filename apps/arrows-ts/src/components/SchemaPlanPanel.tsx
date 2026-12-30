import React, { useEffect, useMemo, useState } from 'react';
import { AiProgress } from './AiProgress';
import { Button, Icon, Label } from 'semantic-ui-react';
import { ImageInfo } from '@neo4j-arrows/graphics';
import { CheckTarget } from '../utils/schemaChecks';
import { SchemaMemory } from '../utils/schemaMemory';
import { PlanStep, PreparedStep, unrelatedChanges } from '../utils/schemaPlan';
import { SCHEMA_NAME, EntityChange, FieldChange, Selection, allKeys, changeKey, toggleChange } from '../utils/schemaPreview';
import { Decided, SchemaPlan } from '../utils/useSchemaPlan';
import { PANEL_STYLE } from './SchemaCheckPanel';
import { SchemaPreviewModal } from './SchemaPreviewModal';

const GREY = '#64748b';
const wrap: React.CSSProperties = { overflowWrap: 'anywhere' };
const line: React.CSSProperties = { ...wrap, padding: '8px 0', borderTop: '1px solid #e6e8eb' };
const list: React.CSSProperties = { listStyle: 'none', margin: '6px 0 0', padding: 0 };
const button: React.CSSProperties = { margin: 0, overflowWrap: 'anywhere' };
const count = (number: number, name: string) => `${number} ${name}${number === 1 ? '' : 's'}`;

/** The state of the plan in a few words, for its button on the canvas. */
export const planLabel = ({ phase, history }: SchemaPlan) => ({
  idle: 'Prepare a plan',
  working: `Preparing step ${history.length + 1}`,
  waiting: `Step ${history.length + 1} waits for you`,
  done: 'Prepare a plan',
  failed: 'Plan interrupted',
}[phase]);

const STATUS = {
  added: { color: 'green', icon: 'plus' }, removed: { color: 'red', icon: 'minus' }, modified: { color: 'orange', icon: 'pencil' },
} as const;

const Fields = ({ fields }: { fields: FieldChange[] }) => <>
  {fields.map(({ label, before, after }, index) => (
    <div key={index} style={{ ...wrap, whiteSpace: 'pre-wrap', marginTop: 4 }}>
      <span style={{ color: GREY }}>{label}: </span>
      {before && <del style={{ background: '#fef2f2', color: '#991b1b' }}>{before}</del>}{before && after && ' '}
      {after && <ins style={{ background: '#f0fdf4', color: '#166534', textDecoration: 'none' }}>{after}</ins>}
    </div>
  ))}
</>;

const Choice = ({ label, checked, onChange, children }: { label: string; checked: boolean; onChange: () => void; children: React.ReactNode }) => (
  <li style={{ ...line, display: 'flex', gap: 8 }}>
    <input type="checkbox" aria-label={`Include ${label}`} checked={checked} onChange={onChange}
      style={{ width: 16, height: 16, marginTop: 3, flexShrink: 0, cursor: 'pointer' }} />
    <div style={{ flex: 1, minWidth: 0, opacity: checked ? 1 : 0.5 }}>{children}</div>
  </li>
);

const Change = ({ change: { status, title, entity, fields }, extra }: { change: EntityChange; extra: boolean }) => <>
  <Label size="mini" color={STATUS[status].color}><Icon name={STATUS[status].icon} />{status}</Label>{' '}
  <strong>{title}</strong> <span style={{ color: GREY }}>{entity}</span>
  {extra && <div style={{ color: '#b45309' }}><Icon name="warning sign" />This goes beyond the problem: check it with care.</div>}
  {/* What a new or removed entry contains is less important than what changes in the others */}
  {status === 'modified' ? <Fields fields={fields} /> : fields.length > 0 && (
    <details><summary style={{ cursor: 'pointer', color: GREY }}>Details</summary><Fields fields={fields} /></details>
  )}
</>;

/** One step: the problems, what the plan proposes, and the answers of the user. */
const Step = ({ prepared, plan, cachedImages, onFocus }: {
  prepared: PreparedStep;
  plan: SchemaPlan;
  cachedImages: Record<string, ImageInfo>;
  onFocus: (entity: CheckTarget) => void;
}) => {
  const { graph, step: { findings }, actions, chosen, outcome, unimproved } = prepared;
  const { outdated } = plan;
  const proposal = outcome?.proposal;
  const everything = useMemo<Selection>(() => (proposal ? allKeys({ ...proposal, diagramName: proposal.renamed }) : new Set()), [proposal]);
  const [selected, setSelected] = useState(everything);
  const [text, setText] = useState('');
  const [comparing, setComparing] = useState(false);
  const extra = useMemo(() => unrelatedChanges(prepared), [prepared]);
  const canRetry = !!chosen && 'prompt' in chosen;
  const because = (chosen && 'prompt' in chosen && chosen.because) || [];
  const others = actions.filter(({ label }) => label !== chosen?.label);
  const toggleField = (label: string) => {
    const next = new Set(selected);
    if (!next.delete(label)) next.add(label);
    setSelected(next);
  };
  const apply = (selection?: Selection) => plan.apply(selection && selection.size < everything.size ? selection : undefined);

  return <>
    <ul aria-label="Problems of this step" style={{ ...list, marginTop: 0 }}>
      {findings.map(({ subject, message, entity, monitorKey }, index) => (
        <li key={index} style={{ marginBottom: 6 }}>
          <button type="button" title="Show it on the diagram" onClick={() => onFocus(entity)}
            style={{ ...wrap, padding: 0, border: 0, background: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
            <strong>{subject}</strong>: {message}{monitorKey && <span title="Found by a model: it can be mistaken" style={{ color: GREY }}> (AI)</span>}
          </button>
        </li>
      ))}
    </ul>

    {outdated ? (
      <div role="alert" style={{ ...line, color: '#92400e' }}>
        <p style={{ marginBottom: 6 }}>You changed the schema. The plan continues from your version.</p>
        <Button size="tiny" primary content="Continue from here" onClick={plan.again} style={button} />
      </div>
    ) : <>
      {proposal ? (
        <section aria-label="Proposal" style={{ marginTop: 10 }}>
          <strong>Proposal{chosen ? `: ${chosen.label}` : ''}</strong>
          {because.length > 0 && (
            <details style={{ ...wrap, color: GREY }}>
              <summary style={{ cursor: 'pointer' }}>New answer, after the doubts about the last one</summary>
              {because.map((doubt) => <div key={doubt}>{doubt}</div>)}
            </details>
          )}
          <ul style={list}>
            {[...(proposal.renamed ? [{ label: SCHEMA_NAME, ...proposal.renamed }] : []), ...proposal.schemaChanges].map((field) => (
              <Choice key={field.label} label={field.label} checked={selected.has(field.label)} onChange={() => toggleField(field.label)}>
                <Fields fields={[field]} />
              </Choice>
            ))}
            {proposal.changes.map((change, index) => (
              <Choice key={index} label={`${change.status} ${change.entity} ${change.title}`} checked={selected.has(changeKey(index))}
                onChange={() => setSelected(toggleChange(selected, index, proposal.requires))}>
                <Change change={change} extra={extra.has(index)} />
              </Choice>
            ))}
          </ul>
          {!outcome.checked ? <AiProgress kind="plan-check">Checking this proposal…</AiProgress> : outcome.doubts.length ? (
            <div role="alert" style={{ ...wrap, padding: '8px 10px', border: '1px solid #f59e0b', borderRadius: 6, background: '#fffbeb' }}>
              <strong><Icon name="warning sign" color="orange" />The checks have doubts</strong>
              {outcome.doubts.map((doubt) => <div key={doubt}>{doubt}</div>)}
              {unimproved !== undefined && <div style={{ marginTop: 6 }}><strong>I found nothing better, so this is still the proposal of before.</strong> {unimproved}</div>}
              {canRetry && <Button size="mini" basic content="Try to do better" onClick={plan.retry} style={{ ...button, marginTop: 6 }} />}
            </div>
          ) : <div style={{ color: '#15803d' }}><Icon name="check" />It solves the problem and loses nothing else.</div>}
          {outcome.followUps.length > 0 && (
            <details style={{ ...wrap, color: GREY, marginTop: 4 }}>
              <summary style={{ cursor: 'pointer' }}>It leads to {count(outcome.followUps.length, 'more problem')}, for the next steps</summary>
              {outcome.followUps.map((followUp) => <div key={followUp}>{followUp}</div>)}
            </details>
          )}
        </section>
      ) : (
        <p style={{ ...line, marginTop: 8 }}>
          {outcome ? `I have no good proposal. ${outcome.reasons[outcome.reasons.length - 1] ?? ''} Tell me what you would like, or change the diagram yourself.`
            : 'This one needs you: change it on the diagram and then continue, or tell me what you would like.'}
        </p>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0' }}>
        {proposal && <Button size="tiny" primary icon="check" content={selected.size < everything.size ? `Apply ${selected.size} of ${everything.size}` : 'Apply'}
          disabled={!selected.size} onClick={() => apply(selected)} style={button} title="Undo takes it back" />}
        <Button size="tiny" basic content="Skip" onClick={plan.skip} style={button} title="Leave it as it is for now. Another plan can propose it again." />
        <Button size="tiny" basic content="Never propose it" onClick={() => plan.reject(text)} style={button}
          title="The next plans will leave it out. What you wrote below is remembered as the reason." />
        {proposal && <Button size="tiny" basic icon="columns" content="Compare" onClick={() => setComparing(true)} style={button} title="See the diagram before and after" />}
      </div>
      {others.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <span style={{ color: GREY }}>Or: </span>
          {others.map((action, index) => (
            <Button key={index} size="mini" basic color="blue" content={action.label} onClick={() => plan.choose(action)} style={{ ...button, marginRight: 6, marginBottom: 4 }}
              title={'fix' in action ? 'Propose this change' : 'Ask the model for this instead'} />
          ))}
        </div>
      )}
      <form onSubmit={(event) => { event.preventDefault(); if (text.trim()) plan.ask(text.trim()); }}>
        <textarea aria-label="What you would prefer" rows={2} maxLength={500} value={text} onChange={({ target }) => setText(target.value)}
          placeholder="Would you prefer something else? Write it here"
          style={{ width: '100%', padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 4, font: 'inherit', resize: 'vertical' }} />
        <Button type="submit" size="tiny" basic color="blue" icon="magic" content="Propose again" disabled={!text.trim()} style={button} />
      </form>
    </>}
    {comparing && proposal && (
      <SchemaPreviewModal cachedImages={cachedImages} onClose={() => setComparing(false)}
        preview={{ ...proposal, diagramName: proposal.renamed, before: graph, apply }} />
    )}
  </>;
};

const OUTCOMES = {
  applied: { icon: 'check', color: 'green', label: 'Applied' }, skipped: { icon: 'arrow right', color: 'grey', label: 'Skipped' },
  rejected: { icon: 'ban', color: 'grey', label: 'Not to propose' },
} as const;

const History = ({ history }: { history: Decided[] }) => (history.length ? (
  <details style={line}>
    <summary style={{ cursor: 'pointer' }}>{count(history.length, 'step')} behind</summary>
    {history.map(({ title, outcome }, index) => (
      <div key={index} style={{ ...wrap, marginTop: 4 }}>
        <Icon name={OUTCOMES[outcome].icon} color={OUTCOMES[outcome].color} aria-label={OUTCOMES[outcome].label} title={OUTCOMES[outcome].label} />{title}
      </div>
    ))}
  </details>
) : null);

/** Go through the problems of the whole schema, one step at a time. */
export const SchemaPlanPanel = ({ hidden, plan, steps, refused, monitored, checking, username, memory, cachedImages, onFocus, onClose }: {
  // Closed, but it keeps what the user wrote and selected
  hidden: boolean;
  plan: SchemaPlan;
  // What a new plan would go through, as far as the monitor knows
  steps: PlanStep[];
  // Whether there are also problems that the user does not want to see in a plan
  refused: boolean;
  monitored: boolean;
  checking: boolean;
  username?: string;
  memory: SchemaMemory;
  cachedImages: Record<string, ImageInfo>;
  onFocus: (entity: CheckTarget) => void;
  onClose: () => void;
}) => {
  const { phase, progress, current, history, message, start, stop, again } = plan;
  // Show on the diagram what the step is about
  useEffect(() => {
    if (hidden) return;
    const entities = current?.step.findings.map(({ entity }) => entity) ?? [];
    if (entities.length === 1 && entities[0].kind !== 'schema') onFocus(entities[0]);
    // Only when a new step arrives or the panel opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.step, hidden]);

  // "Never propose it" can be taken back
  const rejected = memory.decisions.filter(({ outcome }) => outcome === 'rejected');
  const [restoring, setRestoring] = useState(false);
  const restore = async () => {
    setRestoring(true);
    for (const { problem } of rejected) await memory.undo(problem);
  };

  const number = history.length + 1;
  const ahead = current?.ahead ?? [];
  const applied = history.filter(({ outcome }) => outcome === 'applied').length;
  const problems = steps.reduce((total, { findings }) => total + findings.length, 0);

  return (
    <section aria-label="Plan" data-plan style={hidden ? { display: 'none' } : PANEL_STYLE}>
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '12px 14px 8px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ fontSize: 15 }}><Icon name="list ol" />{current ? `Step ${number}` : 'Plan for the schema'}</strong>
          {current && <div style={{ color: GREY }}>{ahead.length ? `then about ${count(ahead.length, 'step')}` : 'the last one, for now'}</div>}
        </div>
        <Button icon="close" size="mini" basic aria-label="Close" title="Close. The plan waits for you." onClick={onClose} style={{ margin: 0 }} />
      </header>
      <div style={{ overflowY: 'auto', padding: '0 14px 8px' }}>
        {phase === 'working' && (
          <AiProgress kind="plan-step">
            {progress?.title ? <>Preparing step {number}. <strong>{progress.title}</strong></> : 'Looking for the next problem…'}
          </AiProgress>
        )}
        {phase === 'waiting' && current && (
          <Step key={plan.serial} prepared={current} plan={plan} cachedImages={cachedImages} onFocus={onFocus} />
        )}
        {phase === 'waiting' && ahead.length > 0 && (
          <details style={{ ...line, marginTop: 10 }}>
            <summary style={{ cursor: 'pointer' }}>{count(ahead.length, 'step')} ahead</summary>
            {ahead.map((title, index) => <div key={index} style={{ ...wrap, marginTop: 4 }}>{title}</div>)}
          </details>
        )}
        {phase === 'done' && (
          <p role="status"><strong>{applied ? `Done: ${count(applied, 'step')} applied` : 'Done'}{history.length > applied ? `, ${history.length - applied} left as they are` : ''}.</strong></p>
        )}
        {(phase === 'idle' || phase === 'done') && <>
          {phase === 'idle' && (
            <p style={{ color: GREY }}>
              Goes through all the problems of the schema with you. Each step proposes a correction and checks it. You apply it, change it or skip it, and the next step starts from there.
            </p>
          )}
          {steps.length > 0 ? <>
            <strong>{phase === 'done' ? 'Still there: ' : ''}{count(problems, 'problem')} in {count(steps.length, 'step')}</strong>
            <ol aria-label="Steps" style={{ ...list, listStyle: 'none' }}>
              {steps.map(({ title, findings }, index) => (
                <li key={index} style={line}>
                  <button type="button" title={findings.map(({ subject, message: text }) => `${subject}: ${text}`).join('\n')} onClick={() => onFocus(findings[0].entity)}
                    style={{ ...wrap, padding: 0, border: 0, background: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>{index + 1}. {title}</button>
                </li>
              ))}
            </ol>
          </> : (
            <p>{checking ? 'The monitor is still checking the schema.' : refused ? 'You asked not to propose the remaining problems.' : monitored ? 'The monitor reports no other problem to solve.'
              : 'The monitor could not complete its checks.'}</p>
          )}
        </>}
        <History history={history} />
      </div>
      <footer style={{ padding: '10px 14px', borderTop: '1px solid #e6e8eb' }}>
        {restoring && rejected.length > 0 && memory.error && <p role="alert" style={{ color: '#b45309', marginBottom: 8 }}>{memory.error}</p>}
        {message && <p role="alert" style={{ color: '#b45309', marginBottom: 8 }}>{message}</p>}
        {!username ? 'Sign in to prepare a plan.' : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(phase === 'idle' || phase === 'done') && (
              <Button size="tiny" primary icon="play" content="Start" disabled={!steps.length} onClick={start} style={button}
                title="From the Gold plan. A whole plan uses one intelligent operation." />
            )}
            {(phase === 'idle' || phase === 'done') && rejected.length > 0 && (
              <Button size="tiny" basic content={`Propose refused ones again (${rejected.length})`} onClick={restore} style={button}
                title={rejected.map(({ subject, message: text }) => `${subject}: ${text}`).join('\n')} />
            )}
            {phase === 'failed' && <Button size="tiny" primary icon="redo" content="Try again" onClick={again} style={button} />}
            {(phase === 'working' || phase === 'waiting' || phase === 'failed') && (
              <Button size="tiny" basic icon="stop" content="End the plan" onClick={stop} style={button} title="Keep what you applied and leave the rest as it is" />
            )}
          </div>
        )}
      </footer>
    </section>
  );
};
