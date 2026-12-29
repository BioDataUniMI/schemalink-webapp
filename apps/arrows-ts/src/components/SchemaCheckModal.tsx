import React, { useState } from 'react';
import { Button, Icon, Modal } from 'semantic-ui-react';
import { generate } from '@neo4j-arrows/api';
import { inspectSchema, reviewPrompt } from '../utils/schemaChecks';

interface Props {
  report: ReturnType<typeof inspectSchema>;
  onClose: () => void;
  username?: string;
}

export function SchemaCheckModal({ report, onClose, username }: Props) {
  const [loading, setLoading] = useState(false);
  const [review, setReview] = useState('');
  const [error, setError] = useState('');
  const { findings, title, classes, links } = report;
  const empty = !classes.length && !links.length;
  const errors = findings.filter(f => f.severity === 'Error').length;
  const warnings = findings.length - errors;

  async function checkMeaning() {
    if (!username || loading) return;
    setLoading(true);
    setError('');
    // Reuse the existing read-only explanation permissions and usage records.
    const operation = classes.length === 1 && !links.length ? 'ExplainClass' :
      links.length === 1 && !classes.length ? 'ExplainRelationship' : 'ExplainEntities';
    const post = (url: string, body: object) => fetch(url, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    try {
      const permission = await post(import.meta.env.VITE_CAN_PERFORM_OPERATION_ENDPOINT, { username, operation });
      const result = await permission.json();
      if (!permission.ok || result.allowed !== true) {
        setError(result.reason || 'Semantic review is unavailable for this account.');
        return;
      }
      const text = await generate(reviewPrompt(report), import.meta.env.VITE_OPENAI_ASK_ENDPOINT, operation, [], [], '');
      setReview(text);
      const logged = await post(import.meta.env.VITE_USER_OPERATION_ENDPOINT, { username, operationName: operation });
      if (!logged.ok) setError('Review completed, but usage could not be recorded.');
    } catch {
      setError('Could not complete the semantic review. The structural checks are still available.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal open size="small" onClose={onClose} closeIcon>
      <Modal.Header>Detect inconsistencies</Modal.Header>
      <Modal.Content scrolling>
        <h3 style={{ overflowWrap: 'anywhere' }}>{title}</h3>
        <div role="status" style={{ marginBottom: 16 }}>
          {empty ? 'Add a class or relationship to start checking the schema.' :
            findings.length ? `${errors} error${errors === 1 ? '' : 's'} · ${warnings} warning${warnings === 1 ? '' : 's'}` :
              'No structural inconsistencies found.'}
        </div>
        {['Error', 'Warning'].map(level => findings.filter(f => f.severity === level).map((f, index) => (
          <div key={level + index} style={{ display: 'flex', gap: 10, padding: '12px 0', borderTop: '1px solid #e6e8eb' }}>
            <Icon name={level === 'Error' ? 'times circle' : 'warning sign'}
              color={level === 'Error' ? 'red' : 'orange'} />
            <div style={{ overflowWrap: 'anywhere' }}>
              <strong>{level} · {f.subject}</strong>
              <div>{f.message}</div>
            </div>
          </div>
        )))}
        {!empty && <>
          <h4>Semantic review</h4>
          {review ? <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{review}</div> :
            <p>{username ? 'Optional AI review of the scope above. Uses one intelligent operation.' :
              'Sign in to request an AI review of possible contradictions.'}</p>}
          {error && <p role="alert">{error}</p>}
        </>}
      </Modal.Content>
      <Modal.Actions>
        {!empty && username && !review &&
          <Button primary loading={loading} disabled={loading} onClick={checkMeaning}>Review with AI</Button>}
        <Button onClick={onClose}>Close</Button>
      </Modal.Actions>
    </Modal>
  );
}
