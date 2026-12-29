import React, { useEffect, useMemo, useState } from 'react';
import { Button, Icon } from 'semantic-ui-react';
import { CommandKind, Graph } from '@neo4j-arrows/model';
import { reviewSchema } from '@neo4j-arrows/api';
import { CheckTarget, Finding, Severity, correctionPrompt, inspectSchema } from '../utils/schemaChecks';
import { Concern, concernFindings, toConcerns } from '../utils/schemaMeaning';
import { SchemaMemory } from '../utils/schemaMemory';
import { summarizeSchema } from '../utils/schemaMonitor';
import { Fix } from '../utils/schemaFixes';
import { operationDenied, recordOperation, useSolveFinding } from '../utils/intelligentOperations';

export const SEVERITY = {
  Error: { icon: 'times circle', color: 'red', hex: '#dc2626' },
  Warning: { icon: 'warning sign', color: 'yellow', hex: '#eab308' },
  Note: { icon: 'info circle', color: 'grey', hex: '#64748b' },
} as const;

// As many as the API accepts in one request
const REVIEW_BATCH = 25;

export const PANEL_WIDTH = 370;
const MARGIN = 12;
/** How much of the canvas the open panel covers. */
export const PANEL_SPACE = PANEL_WIDTH + 2 * MARGIN;

interface Props {
  report: ReturnType<typeof inspectSchema>;
  graph: Graph;
  target: CheckTarget;
  monitored: boolean;
  username?: string;
  onFix: (fix: Fix) => void;
  onIgnore: (finding: Finding) => void;
  ignored: ReadonlySet<string>;
  memory: SchemaMemory;
  onFocus: (entity: CheckTarget) => void;
  onShowAll: () => void;
  onClose: () => void;
}

const OUTCOMES = { accepted: 'Applied', rejected: 'Rejected', ignored: 'Ignored' } as const;

/** What the user decided before, which can be changed. */
const PastDecisions = ({ memory: { decisions, error, undo } }: { memory: SchemaMemory }) => {
  if (!decisions.length) return null;
  return (
    <details style={{ borderTop: '1px solid #e6e8eb', padding: '10px 0' }}>
      <summary style={{ cursor: 'pointer' }}>{decisions.length} past decision{decisions.length === 1 ? '' : 's'}</summary>
      {error && <p role="alert" style={{ margin: '8px 0 0', color: '#b45309' }}>{error}</p>}
      <ul aria-label="Past decisions" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
        {decisions.map(({ problem, subject, message, outcome, reason, date }) => (
          <li key={problem} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid #e6e8eb' }}>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>{subject}</strong>
              <div>{message}</div>
              <small style={{ color: '#64748b' }}>
                {OUTCOMES[outcome]} on {new Date(date).toLocaleDateString()}{reason ? `: ${reason}` : ''}
              </small>
            </div>
            <Button size="mini" basic content="Undo" style={{ margin: 0 }}
              title={outcome === 'accepted' ? 'Forget this decision. The schema does not change.' : 'Forget this decision, so that the problem is reported again'}
              onClick={() => undo(problem)} />
          </li>
        ))}
      </ul>
    </details>
  );
};

export function SchemaCheckPanel({ report, graph, target, monitored, username, onFix, onIgnore, ignored, memory, onFocus, onShowAll, onClose }: Props) {
  const [reviewing, setLoading] = useState(false);
  // Undefined until the user asks for it
  const [review, setReview] = useState<Concern[]>();
  const [error, setError] = useState('');
  const { start, solve, starting } = useSolveFinding();
  const loading = reviewing || starting;
  const { findings, title, classes, links } = report;
  const empty = !classes.length && !links.length;
  const bySeverity = (severity: Severity) => findings.filter((finding) => finding.severity === severity);
  const notes = bySeverity('Note');
  const count = (severity: Severity) => {
    const { length } = bySeverity(severity);
    return length ? [`${length} ${severity.toLowerCase()}${length === 1 ? '' : 's'}`] : [];
  };
  const summary = [...count('Error'), ...count('Warning'), ...count('Note')].join(' · ');
  const concerns = useMemo(() => (review ? concernFindings(summarizeSchema(graph), review, (key) => ignored.has(key)) : []), [graph, review, ignored]);
  const corrections = correctionPrompt({ findings: [...findings, ...concerns] });

  const targetKey = target.kind === 'schema' ? '' : target.id;
  useEffect(() => {
    setReview(undefined);
    setError('');
  }, [targetKey]);

  // The applied changes give new ids to the classes, so only the report of the whole schema stays valid.
  const launch = async (starting: Promise<string>) => {
    const denied = await starting;
    setError(denied);
    if (denied) return;
    if (target.kind !== 'schema') onClose();
  };

  async function checkMeaning() {
    if (!username || loading) return;
    setLoading(true);
    setError('');
    // Reuse the existing read-only explanation permissions and usage records.
    const operation = classes.length === 1 && !links.length ? 'ExplainClass' :
      links.length === 1 && !classes.length ? 'ExplainRelationship' : 'ExplainEntities';
    try {
      const denied = await operationDenied(username, operation);
      if (denied) {
        setError(denied);
        return;
      }
      const schema = summarizeSchema(graph);
      const found: Concern[] = [];
      for (let start = 0; start < Math.max(classes.length, links.length); start += REVIEW_BATCH) {
        const targets = [classes, links].map((entries) => entries.slice(start, start + REVIEW_BATCH).map(({ id }) => id));
        found.push(...toConcerns(await reviewSchema(username, schema,
          { classes: targets[0], relationships: targets[1] }, import.meta.env.VITE_OPENAI_REVIEW_ENDPOINT), schema));
      }
      setReview(found);
      if (!await recordOperation(username, operation)) setError('Review completed, but usage could not be recorded.');
    } catch {
      setError('Could not complete the semantic review. The structural checks are still available.');
    } finally {
      setLoading(false);
    }
  }

  const row = (finding: Finding, index: number) => {
    const { icon, color } = SEVERITY[finding.severity];
    const { monitorKey } = finding;
    const operations = username ? finding.operations ?? [] : [];
    return (
      <li key={`${finding.severity}-${index}`} style={{ padding: '10px 0', borderTop: '1px solid #e6e8eb' }}>
        <button
          type="button"
          title={finding.entity.kind === 'schema' ? 'Show the fields of the schema' : 'Show it on the diagram'}
          onClick={() => onFocus(finding.entity)}
          style={{ display: 'flex', gap: 8, width: '100%', padding: 0, border: 0, background: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}
        >
          <Icon name={icon} color={color} aria-label={finding.severity} />
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>{finding.subject}</strong>
            <span style={{ display: 'block' }}>
              {finding.message}
              {monitorKey && <span title="Found by a model: it can be mistaken" style={{ color: '#64748b' }}> (AI)</span>}
            </span>
          </span>
        </button>
        {(finding.fixes.length + operations.length > 0 || monitorKey) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0 0 26px' }}>
            {finding.fixes.map((fix) => (
              <Button key={fix.label} size="mini" basic content={fix.label} onClick={() => onFix(fix)}
                style={{ margin: 0, overflowWrap: 'anywhere' }} />
            ))}
            {operations.map(({ kind, label }) => (
              <Button key={kind} size="mini" basic color="blue" icon="magic" content={label} disabled={loading} style={{ margin: 0 }}
                title="Proposes changes to review. Uses one intelligent operation." onClick={() => launch(solve(finding, kind))} />
            ))}
            {monitorKey && <Button size="mini" basic content="Ignore" style={{ margin: 0 }}
              title="Accept it as it is. It is checked again only if you change it." onClick={() => onIgnore(finding)} />}
          </div>
        )}
      </li>
    );
  };

  const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0 };
  return (
    <section
      aria-label="Detect inconsistencies"
      style={{
        position: 'absolute', top: MARGIN, left: MARGIN, zIndex: 10, width: PANEL_WIDTH, maxWidth: `calc(100% - ${2 * MARGIN}px)`,
        // Leave the badge in the bottom corner visible
        maxHeight: 'calc(100% - 76px)', display: 'flex', flexDirection: 'column',
        background: 'white', border: '1px solid #d4d4d5', borderRadius: 8, boxShadow: '0 4px 18px rgba(0,0,0,0.14)',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '12px 14px 8px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ fontSize: 15 }}>Detect inconsistencies</strong>
          <div style={{ color: '#64748b', overflowWrap: 'anywhere' }}>
            {title}
            {target.kind !== 'schema' && <>
              {' · '}
              <button type="button" onClick={onShowAll}
                style={{ padding: 0, border: 0, background: 'none', font: 'inherit', color: '#2185d0', cursor: 'pointer' }}>
                Check entire schema
              </button>
            </>}
          </div>
          <div role="status">
            {empty ? 'Nothing to check here.' : summary || (monitored ? 'Everything looks good.' : 'No structural inconsistencies found.')}
          </div>
        </div>
        <Button icon="close" size="mini" basic aria-label="Close" title="Close" onClick={onClose} style={{ margin: 0 }} />
      </header>
      <div style={{ overflowY: 'auto', padding: '0 14px 8px' }}>
        <ul style={list}>{[...bySeverity('Error'), ...bySeverity('Warning')].map((finding, index) => row(finding, index))}</ul>
        {notes.length > 0 && (
          <details open={notes.length === findings.length} style={{ borderTop: '1px solid #e6e8eb', padding: '10px 0' }}>
            <summary style={{ cursor: 'pointer' }}>{notes.length} note{notes.length === 1 ? '' : 's'}</summary>
            <ul style={{ ...list, marginTop: 8 }}>{notes.map((finding, index) => row(finding, index))}</ul>
          </details>
        )}
        {review && <>
          <h4 style={{ margin: '10px 0 4px' }}>Semantic review</h4>
          {concerns.length
            ? <ul style={list}>{concerns.map((finding, index) => row(finding, index))}</ul>
            : <p style={{ color: '#64748b' }}>{review.length ? 'Nothing left to review.' : 'The model found nothing to correct.'}</p>}
        </>}
        {target.kind === 'schema' && <PastDecisions memory={memory} />}
      </div>
      {!empty && (
        <footer style={{ padding: '10px 14px', borderTop: '1px solid #e6e8eb' }}>
          {error && <p role="alert" style={{ color: '#b91c1c', marginBottom: 8 }}>{error}</p>}
          {username ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <Button size="tiny" loading={loading} disabled={loading} onClick={checkMeaning} style={{ margin: 0 }}
                title="Look for contradictions and gaps in what the schema means, with an operation to solve each one. Uses one intelligent operation."
                content={review ? 'Review again' : 'Review with AI'} />
              <Button size="tiny" primary icon="magic" content="Fix with AI" disabled={loading || !corrections} style={{ margin: 0 }}
                title={corrections
                  ? 'Propose changes that you can accept one by one. Uses one intelligent operation.'
                  : 'Nothing to correct with AI. Use the buttons of each problem, or run the review first.'}
                onClick={() => launch(start(CommandKind.FixInconsistencies, corrections))} />
            </div>
          ) : 'Sign in to review and correct the schema with AI.'}
        </footer>
      )}
    </section>
  );
}
