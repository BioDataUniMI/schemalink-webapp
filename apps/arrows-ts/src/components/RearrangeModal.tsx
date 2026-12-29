import React, { useState } from 'react';
import { Button, Modal } from 'semantic-ui-react';
import { ImageInfo } from '@neo4j-arrows/graphics';
import { Rearrangement } from '../utils/rearrange';
import { Diagram } from './SchemaPreviewModal';

const MEASURES = [
  ['crossings', 'Crossing relationships'],
  ['covered', 'Relationships passing over other classes'],
  ['overlaps', 'Overlapping classes'],
  ['cramped', 'Relationships too short for their label'],
] as const;

interface Props {
  // Null when the diagram cannot be improved
  rearrangement: Rearrangement | null;
  // Another arrangement, different from the earlier ones
  onRetry: (earlier: Rearrangement[]) => Rearrangement | null;
  cachedImages: Record<string, ImageInfo>;
  onApply: (rearrangement: Rearrangement) => void;
  onClose: () => void;
}

export const RearrangeModal = ({ rearrangement: first, onRetry, cachedImages, onApply, onClose }: Props) => {
  const [proposals, setProposals] = useState(first ? [first] : []);
  const [current, setCurrent] = useState(0);
  const rearrangement = proposals[current];
  const retry = () => {
    const next = onRetry(proposals);
    if (!next) return;
    setProposals([...proposals, next]);
    setCurrent(proposals.length);
  };

  if (!rearrangement) {
    return (
      <Modal open size="tiny" onClose={onClose}>
        <Modal.Header>Rearrange schema</Modal.Header>
        <Modal.Content>The schema is already well arranged.</Modal.Content>
        <Modal.Actions>
          <Button icon="refresh" content="Try a different arrangement" onClick={retry} />
          <Button content="Close" onClick={onClose} />
        </Modal.Actions>
      </Modal>
    );
  }
  const { before, after, quality } = rearrangement;
  const measures = MEASURES.filter(([key]) => quality.before[key] || quality.after[key]);
  return (
    <Modal open size="large" closeOnDimmerClick={false} onClose={onClose}>
      <Modal.Header>Rearrange schema</Modal.Header>
      <Modal.Content scrolling>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
          <Diagram title="Before" graph={before} cachedImages={cachedImages} />
          <Diagram title="After" graph={after} cachedImages={cachedImages} />
        </div>
        {measures.length > 0 && (
          <table style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: '#64748b' }}>
                <td />
                <th style={{ padding: '4px 16px' }}>Before</th>
                <th style={{ padding: '4px 16px' }}>After</th>
              </tr>
            </thead>
            <tbody>
              {measures.map(([key, label]) => (
                <tr key={key} style={{ borderTop: '1px solid #e6e8eb' }}>
                  <th scope="row" style={{ padding: '4px 16px 4px 0', textAlign: 'left', fontWeight: 400 }}>{label}</th>
                  <td style={{ padding: '4px 16px', textAlign: 'center' }}>{quality.before[key]}</td>
                  <td style={{ padding: '4px 16px', textAlign: 'center' }}>{quality.after[key]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p style={{ marginTop: 12, color: '#64748b' }}>
          Only positions change: classes, relationships and attributes stay the same.
        </p>
      </Modal.Content>
      <Modal.Actions style={{ display: 'flex', justifyContent: 'space-between' }}>
        <Button content="Discard" onClick={onClose} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {proposals.length > 1 && (
            <>
              <Button basic icon="chevron left" aria-label="Previous arrangement"
                disabled={current === 0} onClick={() => setCurrent(current - 1)} />
              <span role="status">{current + 1} of {proposals.length}</span>
              <Button basic icon="chevron right" aria-label="Next arrangement"
                disabled={current === proposals.length - 1} onClick={() => setCurrent(current + 1)} />
            </>
          )}
          <Button icon="refresh" content="Try another" title="Propose a different arrangement" onClick={retry} />
        </div>
        <Button positive icon="checkmark" labelPosition="right" content="Apply" onClick={() => {
          onApply(rearrangement);
          onClose();
        }} />
      </Modal.Actions>
    </Modal>
  );
};
