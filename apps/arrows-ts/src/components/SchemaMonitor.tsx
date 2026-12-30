import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Button } from 'semantic-ui-react';
import { SchemaPart } from '@neo4j-arrows/api';
import { Graph } from '@neo4j-arrows/model';
import { replaceGraph } from '../actions/graph';
import { ArrowsState } from '../reducers';
import { getPresentGraph } from '../selectors';
import { useSolveFinding } from '../utils/intelligentOperations';
import { EntityTarget, Field, Finding, inspectSchema } from '../utils/schemaChecks';
import { Status, entityKey, monitorFindings, schemaStatus, useMonitorChoice, useSchemaMonitor } from '../utils/schemaMonitor';
import { SchemaMemory, useSchemaMemory } from '../utils/schemaMemory';
import { Known } from '../utils/tryFix';
import { useSessionRenewal } from '../utils/session';
import { SEVERITY } from './SchemaCheckPanel';

export const STATUS: Record<Status, { symbol: string; label: string; background: string; color: string }> = {
  wrong: { symbol: '!', label: 'To correct', background: SEVERITY.Error.hex, color: 'white' },
  improve: { symbol: '!', label: 'Can be improved', background: SEVERITY.Warning.hex, color: '#422006' },
  good: { symbol: '✓', label: 'Good', background: '#16a34a', color: 'white' },
  checking: { symbol: '…', label: 'Checking', background: '#94a3b8', color: 'white' },
};

/** The value after it has stopped changing: a class being dragged changes the graph at every step. */
const useSettled = <T,>(value: T, delay: number): T => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
};

interface Watch extends ReturnType<typeof useMonitorChoice> {
  // The graph that the findings refer to
  settled: Graph;
  // Undefined if the monitor is off
  monitor?: ReturnType<typeof monitorFindings>;
  // Whether the model is comparing the meanings, after the first checks
  comparing: boolean;
  error: string;
  // Do not report a problem again, until its entry changes
  ignore: (finding: Finding) => void;
  // The problems that are not reported any more
  ignored: ReadonlySet<string>;
  known: () => Known;
  learn: (known: Known) => void;
  memory: SchemaMemory;
}

/** What the monitor knows, for both the diagram and the inspector. */
export const SchemaMonitorContext = createContext<Watch | null>(null);

export const SchemaMonitorProvider = ({ children }: { children: React.ReactNode }) => {
  const graph = useSelector((state: ArrowsState) => getPresentGraph(state));
  const user = useSelector((state: ArrowsState) => state.applicationDialogs.userData);
  const username = user?.username;
  const schemaId = useSelector((state: ArrowsState) => state.storage.fileId);
  const diagramName = useSelector((state: ArrowsState) => state.diagramName);
  const settled = useSettled(graph, 200);
  useSessionRenewal(username);
  const { active, denied, choose } = useMonitorChoice(import.meta.env.VITE_OPENAI_ENABLED ? username : undefined);
  const memory = useSchemaMemory(user, schemaId, diagramName);
  const { verdicts, concerns, ignored, known, learn, comparing, error } = useSchemaMonitor(settled, active, username, memory, diagramName);
  const monitor = useMemo(() => (active ? monitorFindings(settled, verdicts, concerns, ignored, diagramName) : undefined),
    [settled, active, verdicts, concerns, ignored, diagramName]);
  const ignore = ({ monitorKey, issue = '', subject, message }: Finding) => {
    if (monitorKey) memory.decide({ problem: monitorKey, issue, subject, message, outcome: 'ignored' });
  };
  return (
    <SchemaMonitorContext.Provider value={{ settled, active, denied, choose, monitor, comparing, error, ignore, ignored, known, learn, memory }}>
      {children}
    </SchemaMonitorContext.Provider>
  );
};

/** The state of an entry with what can improve it, for the inspector. */
const EntryCheck = ({ status, findings, ...attributes }: { status: Status; findings: Finding[] }) => {
  const watch = useContext(SchemaMonitorContext);
  const dispatch = useDispatch();
  const graph = useSelector((state: ArrowsState) => getPresentGraph(state));
  const username = useSelector((state: ArrowsState) => state.applicationDialogs.userData?.username);
  const { solve, starting } = useSolveFinding();
  const [denied, setDenied] = useState('');
  const { symbol, label, background, color } = STATUS[status];
  // Next to a box, which has no state of its own
  const inField = 'data-field-check' in attributes;
  const onlyNotes = inField && findings.every(({ severity }) => severity === 'Note');
  return (
    <div {...attributes} data-state={status} style={{ display: 'flex', gap: 8, marginTop: 6, fontSize: 13 }}>
      <span title={onlyNotes ? 'Suggestion' : label} aria-hidden="true" style={{
        flex: '0 0 16px', height: 16, borderRadius: '50%', background: onlyNotes ? '#94a3b8' : background, color: onlyNotes ? 'white' : color,
        fontSize: 11, fontWeight: 700, lineHeight: '16px', textAlign: 'center',
      }}>{onlyNotes ? 'i' : symbol}</span>
      <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {!inField && !findings.some(({ severity }) => severity !== 'Note') && <span style={{ color: '#64748b' }}>{label}</span>}
        {findings.map((finding, index) => {
          const { message, severity, fixes, operations = [], monitorKey } = finding;
          return (
            <div key={`${message}-${index}`} style={{ marginBottom: 8, color: severity === 'Note' ? '#64748b' : undefined }}>
              {message}
              {monitorKey && <span title="Found by a small model: it can be mistaken" style={{ color: '#64748b' }}> (AI)</span>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {fixes.map((fix) => (
                  <Button key={fix.label} type="button" size="mini" basic content={fix.label} style={{ margin: 0, overflowWrap: 'anywhere' }}
                    onClick={() => dispatch(replaceGraph(fix.apply(graph)))} />
                ))}
                {username && operations.map(({ kind, label: action }) => (
                  <Button key={kind} type="button" size="mini" basic color="blue" icon="magic" content={action} disabled={starting} style={{ margin: 0 }}
                    title="Proposes changes to review. Uses one intelligent operation."
                    onClick={async () => setDenied(await solve(finding, kind))} />
                ))}
                {monitorKey && <Button type="button" size="mini" basic content="Ignore" style={{ margin: 0 }}
                  title="Accept it as it is. It is checked again only if you change it." onClick={() => watch?.ignore(finding)} />}
              </div>
            </div>
          );
        })}
        {denied && <div role="alert" style={{ color: '#b91c1c', marginTop: 4 }}>{denied}</div>}
      </div>
    </div>
  );
};

/** The state of a text about the schema. Shown next to its field while the monitor is on. */
export const SchemaTextCheck = ({ part }: { part: SchemaPart }) => {
  const watch = useContext(SchemaMonitorContext);
  const diagramName = useSelector((state: ArrowsState) => state.diagramName);
  if (!watch?.monitor) return null;
  const { settled, monitor: { findings, pending }, error } = watch;
  const key = entityKey({ kind: 'schema', part });
  const own = findings.filter(({ entity }) => entityKey(entity) === key);
  const status = schemaStatus(settled, own, pending, diagramName).get(key);
  if (!status || (status === 'checking' && error)) return null;
  return <EntryCheck {...{ 'data-schema-part': part }} status={status} findings={own} />;
};

/** The name of the schema with its state. It is edited in the top bar, so it is here only while the monitor is on. */
export const SchemaNameCheck = () => {
  const watch = useContext(SchemaMonitorContext);
  const diagramName = useSelector((state: ArrowsState) => state.diagramName);
  if (!watch?.monitor) return null;
  return (
    <div className="field">
      <label style={{ margin: 0, fontWeight: 'bold', fontSize: '14px' }}>Name</label>
      <div title="Click the name in the top bar to change it" style={{ overflowWrap: 'anywhere' }}>{diagramName}</div>
      <SchemaTextCheck part="name" />
    </div>
  );
};

/**
 * The state of the selected class or relationship and what is about it as a whole or, with a field, what is about that box.
 * Without the monitor, only its structural problems.
 */
export const EntityCheck = ({ entity, field }: { entity: EntityTarget; field?: Field }) => {
  const watch = useContext(SchemaMonitorContext);
  const ontologies = useSelector((state: ArrowsState) => state.ontologies.ontologies);
  const { kind, id } = entity;
  const settled = watch?.settled;
  const structural = useMemo(() => (settled ? inspectSchema(settled, { kind, id }, ontologies).findings : []), [settled, kind, id, ontologies]);
  if (!watch || !settled) return null;
  const { monitor, error } = watch;
  const key = entityKey(entity);
  const all = [...structural, ...(monitor?.findings ?? [])].filter((finding) => entityKey(finding.entity) === key)
    .flatMap(({ byField, ...finding }): Finding[] => (byField ? byField.map((part) => ({ ...finding, ...part })) : [finding]));
  const own = all.filter((finding) => finding.field === field);
  if (field) {
    if (!own.length) return null;
    const worst = own.some(({ severity }) => severity === 'Error') ? 'wrong' : 'improve';
    return <EntryCheck {...{ 'data-field-check': field }} status={worst} findings={own} />;
  }
  const status = schemaStatus(settled, all, monitor?.pending ?? new Set()).get(key);
  if (monitor ? !status || (status === 'checking' && error) : !own.some(({ severity }) => severity !== 'Note')) return null;
  return <EntryCheck {...{ 'data-entity-check': key }} status={status ?? 'good'} findings={own} />;
};
