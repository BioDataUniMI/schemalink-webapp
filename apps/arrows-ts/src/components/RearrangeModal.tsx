import React from 'react';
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
  cachedImages: Record<string, ImageInfo>;
  onApply: (rearrangement: Rearrangement) => void;
  onClose: () => void;
}

export const RearrangeModal = ({ rearrangement, cachedImages, onApply, onClose }: Props) => {
  if (!rearrangement) {
    return (
      <Modal open size="tiny" onClose={onClose}>
        <Modal.Header>Rearrange diagram</Modal.Header>
        <Modal.Content>The diagram is already well arranged.</Modal.Content>
        <Modal.Actions><Button content="Close" onClick={onClose} /></Modal.Actions>
      </Modal>
    );
  }
  const { before, after, quality } = rearrangement;
  const measures = MEASURES.filter(([key]) => quality.before[key] || quality.after[key]);
  return (
    <Modal open size="large" closeOnDimmerClick={false} onClose={onClose}>
      <Modal.Header>Rearrange diagram</Modal.Header>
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
        <Button positive icon="checkmark" labelPosition="right" content="Apply" onClick={() => {
          onApply(rearrangement);
          onClose();
        }} />
      </Modal.Actions>
    </Modal>
  );
};
