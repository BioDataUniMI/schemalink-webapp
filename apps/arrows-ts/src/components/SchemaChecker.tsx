import React, { useContext, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Icon } from 'semantic-ui-react';
import { Graph } from '@neo4j-arrows/model';
import { hideSchemaCheck, showSchemaCheck } from '../actions/applicationDialogs';
import { replaceGraph } from '../actions/graph';
import { clearSelection, focusEntity } from '../actions/selection';
import { ArrowsState } from '../reducers';
import { entityPosition, getPresentGraph, getVisualGraph } from '../selectors';
import { CheckTarget, EntityTarget, Finding, inspectSchema } from '../utils/schemaChecks';
import { Status, entityKey, schemaStatus } from '../utils/schemaMonitor';
import { PANEL_SPACE, SchemaCheckPanel } from './SchemaCheckPanel';
import { STATUS, SchemaMonitorContext } from './SchemaMonitor';

const MARKER = 18;
// Right of the main menu when it is open. Its submenus open over the canvas, so they need a higher z-index (Semantic UI: 11).
const BESIDE_MENU = 168;

/** Unit vector perpendicular to a relationship, pointing up, or right if the line is vertical. */
const besideLine = ({ nodes, relationships }: Graph, id: string): [number, number] => {
  const relationship = relationships.find((r) => r.id === id);
  const [from, to] = [relationship?.fromId, relationship?.toId].map((end) => nodes.find((node) => node.id === end)?.position);
  const length = from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
  if (!from || !to || !length) return [0, -1];
  const [x, y] = [(to.y - from.y) / length, (from.x - to.x) / length];
  return y > 0 || (y === 0 && x < 0) ? [-x, -y] : [x, y];
};

const Markers = ({ statuses, findings, onOpen }: {
  statuses: Map<string, Status>;
  findings: Finding[];
  onOpen: (entity: EntityTarget) => void;
}) => {
  const visualGraph = useSelector(getVisualGraph);
  const viewTransformation = useSelector((state: ArrowsState) => state.viewTransformation);

  const messages = new Map<string, string[]>();
  findings.forEach(({ entity, message }) => {
    const key = entityKey(entity);
    messages.set(key, [...(messages.get(key) ?? []), message]);
  });
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      {[...statuses].map(([key, status]) => {
        const [kind, id] = key.split('|') as [EntityTarget['kind'], string];
        const position = entityPosition(visualGraph, { kind, id });
        if (!position) return null;
        const { x, y } = viewTransformation.transform(position);
        // On the border of a class, and beside the name of a relationship.
        const [dx, dy] = kind === 'class'
          ? [0.71, -0.71].map((side) => side * visualGraph.nodes[id].radius * viewTransformation.scale)
          : besideLine(visualGraph.graph, id).map((side) => side * 26 * viewTransformation.scale);
        const { symbol, label, background, color } = STATUS[status];
        const text = [label, ...(messages.get(key) ?? [])].join('\n');
        return (
          <button
            key={key}
            type="button"
            data-status={status}
            title={text}
            aria-label={`${findings.find(({ entity }) => entityKey(entity) === key)?.subject ?? kind}: ${text}`}
            onClick={() => onOpen({ kind, id })}
            style={{
              position: 'absolute', left: x + dx - MARKER / 2, top: y + dy - MARKER / 2, width: MARKER, height: MARKER,
              padding: 0, border: '2px solid white', borderRadius: '50%', background, color,
              fontSize: 11, fontWeight: 700, lineHeight: 1, cursor: 'pointer', pointerEvents: 'auto',
              boxShadow: '0 1px 3px rgba(0,0,0,0.35)',
            }}
          >{symbol}</button>
        );
      })}
    </div>
  );
};

/** The state of the schema: markers on the diagram, counters, the switch of the monitor and the report. */
export const SchemaChecker = () => {
  const dispatch = useDispatch();
  const graph = useSelector((state: ArrowsState) => getPresentGraph(state));
  const ontologies = useSelector((state: ArrowsState) => state.ontologies.ontologies);
  const target = useSelector((state: ArrowsState) => state.applicationDialogs.schemaCheck);
  const username = useSelector((state: ArrowsState) => state.applicationDialogs.userData?.username);

  const watch = useContext(SchemaMonitorContext);
  if (!watch) throw new Error('SchemaChecker needs a SchemaMonitorProvider');
  const { settled, active, denied, choose, comparing, error, ignore, ignored, memory, monitor } = watch;

  const inspect = (scope: CheckTarget) => {
    const report = inspectSchema(settled, scope, ontologies);
    const more = monitor?.findings.filter(({ entity }) =>
      scope.kind === 'schema' || (entity.kind !== 'schema' && entity.kind === scope.kind && entity.id === scope.id)) ?? [];
    const aboutSchema = more.filter(({ entity }) => entity.kind === 'schema');
    return { ...report, findings: [...aboutSchema, ...report.findings, ...more.filter((item) => !aboutSchema.includes(item))] };
  };
  const schema = useMemo(() => inspect({ kind: 'schema' }), [settled, ontologies, monitor]);
  const report = useMemo(() => (!target || target.kind === 'schema' ? schema : inspect(target)), [schema, target]);

  const problems = schema.findings.filter(({ severity }) => severity !== 'Note');
  const allStatuses = [...schemaStatus(settled, problems, monitor?.pending ?? new Set())];
  // Without the monitor nobody checks the texts about the schema
  const statuses = new Map(active ? allStatuses : allStatuses.filter(([key, status]) => status !== 'good' && !key.startsWith('schema|')));
  // These texts count too, but they have no place on the diagram: the inspector shows theirs.
  const marked = new Map([...statuses].filter(([key]) => !key.startsWith('schema|')));
  const count = (status: Status) => [...statuses.values()].filter((value) => value === status).length;
  const checking = (comparing || !!monitor?.pending.size) && !error;

  const open = (next: CheckTarget) => dispatch(showSchemaCheck(next));
  // Without a selection, the inspector shows the description and the guidelines of the schema.
  const focus = (entity: CheckTarget) =>
    dispatch(entity.kind === 'schema' ? clearSelection() : focusEntity(entity, PANEL_SPACE) as any);
  const shown = (['good', 'improve', 'wrong'] as const).filter((status) => count(status));

  return (
    <>
      <Markers statuses={marked} findings={problems} onOpen={(entity) => { open(entity); focus(entity); }} />
      {graph.nodes.length > 0 && (
        <div style={{
          position: 'absolute', top: 12, left: target ? PANEL_SPACE : BESIDE_MENU, zIndex: 10, display: 'flex', alignItems: 'center', gap: 10,
          padding: '6px 12px', background: 'rgba(255,255,255,0.95)', border: '1px solid #d4d4d5', borderRadius: 999,
          boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
        }}>
          {shown.length > 0 && (
            <button
              type="button"
              title="Detect inconsistencies"
              aria-label={`Detect inconsistencies: ${shown.map((status) => `${count(status)} ${STATUS[status].label.toLowerCase()}`).join(', ')}`}
              onClick={() => open({ kind: 'schema' })}
              style={{ display: 'flex', gap: 10, padding: 0, border: 0, background: 'none', font: 'inherit', fontWeight: 700, cursor: 'pointer' }}
            >
              {shown.map((status) => (
                <span key={status} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 11, height: 11, borderRadius: '50%', background: STATUS[status].background }} />
                  {count(status)}
                </span>
              ))}
            </button>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={active}
            disabled={denied !== ''}
            title={denied || error || (active
              ? (checking ? 'Checking: first each entry, then how their meanings fit together. Click to stop.' : 'A small model checks the schema while you edit it. Click to stop.')
              : 'Let a small model check the schema while you edit it. It does not use intelligent operations.')}
            onClick={() => choose(!active)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: 0, border: 0, background: 'none', font: 'inherit',
              color: denied !== '' ? '#94a3b8' : 'inherit', cursor: denied !== '' ? 'not-allowed' : 'pointer',
            }}
          >
            {denied
              ? <Icon name="lock" style={{ margin: 0 }} />
              : <span style={{ width: 26, height: 14, borderRadius: 7, background: active ? '#16a34a' : '#cbd5e1' }}>
                  <span style={{ display: 'block', width: 10, height: 10, margin: 2, marginLeft: active ? 14 : 2, borderRadius: '50%', background: 'white' }} />
                </span>}
            Monitor
            {active && checking && <Icon name="spinner" loading style={{ margin: 0 }} />}
            {active && error && <Icon name="warning sign" color="yellow" aria-label={error} style={{ margin: 0 }} />}
          </button>
        </div>
      )}
      {target && (
        <SchemaCheckPanel
          report={report}
          graph={settled}
          target={target}
          monitored={active}
          username={username}
          onFix={(fix) => dispatch(replaceGraph(fix.apply(graph)))}
          onIgnore={ignore}
          ignored={ignored}
          memory={memory}
          onFocus={focus}
          onShowAll={() => open({ kind: 'schema' })}
          onClose={() => dispatch(hideSchemaCheck())}
        />
      )}
    </>
  );
};
