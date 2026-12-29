import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Icon, Label, Modal } from 'semantic-ui-react';
import { ImageInfo, renderSvgDom } from '@neo4j-arrows/graphics';
import { Graph } from '@neo4j-arrows/model';
import {
  EntityChange,
  FieldChange,
  SCHEMA_NAME,
  SchemaPreview,
  Selection,
  allKeys,
  changeKey,
  highlightChanges,
  toggleChange,
} from '../utils/schemaPreview';

const STATUS = {
  added: { color: 'green', icon: 'plus' },
  removed: { color: 'red', icon: 'minus' },
  modified: { color: 'orange', icon: 'pencil' },
} as const;

const wrap: React.CSSProperties = { overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' };

export const Diagram = ({ title, graph, cachedImages }: {
  title: string;
  graph: Graph;
  cachedImages: Record<string, ImageInfo>;
}) => {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!graph.nodes.length || !container.current) return;
    try {
      const svg = renderSvgDom(graph, cachedImages);
      svg.setAttribute('viewBox', `0 0 ${svg.getAttribute('width')} ${svg.getAttribute('height')}`);
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      container.current.replaceChildren(svg);
      setFailed(false);
    } catch (error) {
      console.error('Could not draw the preview diagram:', error);
      setFailed(true);
    }
  }, [graph, cachedImages]);

  const message = !graph.nodes.length ? 'Empty diagram' : failed ? 'This diagram could not be drawn.' : '';
  return (
    <figure style={{ flex: '1 1 320px', minWidth: 0, margin: 0 }}>
      <figcaption style={{ fontWeight: 700, marginBottom: 6 }}>{title}</figcaption>
      <div style={{ height: 300, padding: 8, border: '1px solid #d4d4d5', borderRadius: 4, background: 'white' }}>
        {message
          ? <div style={{ color: '#64748b' }}>{message}</div>
          : <div ref={container} role="img" aria-label={`${title} diagram`} style={{ height: '100%' }} />}
      </div>
    </figure>
  );
};

const Fields = ({ fields }: { fields: FieldChange[] }) => (
  <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
    <thead>
      <tr style={{ textAlign: 'left', color: '#64748b' }}>
        <th style={{ width: '20%' }}>Field</th>
        <th>Before</th>
        <th>After</th>
      </tr>
    </thead>
    <tbody>
      {fields.map(({ label, before, after }, index) => (
        <tr key={index} style={{ verticalAlign: 'top', borderTop: '1px solid #e6e8eb' }}>
          <td style={{ padding: '4px 8px 4px 0' }}>{label}</td>
          <td style={{ ...wrap, padding: '4px 8px', background: before ? '#fef2f2' : undefined }}>{before ?? '–'}</td>
          <td style={{ ...wrap, padding: '4px 8px', background: after ? '#f0fdf4' : undefined }}>{after ?? '–'}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

const Change = ({ change }: { change: EntityChange }) => {
  const { color, icon } = STATUS[change.status];
  return (
    <section style={{ padding: '12px 0' }}>
      <div style={{ marginBottom: 6, overflowWrap: 'anywhere' }}>
        <Label color={color} size="small">
          <Icon name={icon} />
          {change.status}
        </Label>{' '}
        <strong>{change.title}</strong> <span style={{ color: '#64748b' }}>{change.entity}</span>
      </div>
      {change.fields.length > 0 && <Fields fields={change.fields} />}
    </section>
  );
};

const Choice = ({ checked, label, onChange, children }: {
  checked: boolean;
  label: string;
  onChange: () => void;
  children: React.ReactNode;
}) => (
  <div style={{ display: 'flex', gap: 12, borderTop: '1px solid #e6e8eb' }}>
    <input
      type="checkbox"
      aria-label={`Apply ${label}`}
      checked={checked}
      onChange={onChange}
      style={{ width: 18, height: 18, marginTop: 15, flexShrink: 0, cursor: 'pointer' }}
    />
    <div style={{ flex: 1, minWidth: 0, opacity: checked ? 1 : 0.5 }}>{children}</div>
  </div>
);

export const SchemaPreviewModal = ({ preview, cachedImages, onClose }: {
  preview: SchemaPreview;
  cachedImages: Record<string, ImageInfo>;
  onClose: () => void;
}) => {
  const { before, changes, requires, schemaChanges, sideEffects, schemaSideEffects, diagramName } = preview;
  const everything = useMemo(() => allKeys(preview), [preview]);
  const [selected, setSelected] = useState<Selection>(everything);
  const diagrams = useMemo(() => {
    const applied = changes.filter((_, index) => selected.has(changeKey(index)));
    return {
      before: highlightChanges(before, applied, 'before'),
      after: highlightChanges(preview.merge(selected), applied, 'after'),
    };
  }, [preview, before, changes, selected]);

  const schemaFields = [...(diagramName ? [{ label: SCHEMA_NAME, ...diagramName }] : []), ...schemaChanges];
  const toggleField = (label: string) => {
    const next = new Set(selected);
    if (!next.delete(label)) next.add(label);
    setSelected(next);
  };
  const count = (status: EntityChange['status']) => changes.filter((change) => change.status === status).length;
  const sideEffectCount = sideEffects.length + schemaSideEffects.length;
  const apply = (selection?: Selection) => {
    preview.apply(selection);
    onClose();
  };

  return (
    <Modal open size="large" closeOnDimmerClick={false} closeOnEscape={false}>
      <Modal.Header>Preview changes</Modal.Header>
      <Modal.Content scrolling>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
          <Diagram title="Before" graph={diagrams.before} cachedImages={cachedImages} />
          <Diagram title="After" graph={diagrams.after} cachedImages={cachedImages} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <span role="status" style={{ flex: 1 }}>
            {count('added')} added · {count('modified')} modified · {count('removed')} removed
            {' · '}<strong>{selected.size} of {everything.size} selected</strong>
          </span>
          <Button size="mini" basic content="Select all" disabled={selected.size === everything.size}
            onClick={() => setSelected(everything)} />
          <Button size="mini" basic content="Clear" disabled={!selected.size}
            onClick={() => setSelected(new Set())} />
        </div>
        {schemaFields.map((field) => (
          <Choice key={field.label} label={field.label} checked={selected.has(field.label)} onChange={() => toggleField(field.label)}>
            <div style={{ padding: '12px 0' }}><Fields fields={[field]} /></div>
          </Choice>
        ))}
        {changes.map((change, index) => (
          <Choice key={index} label={`${change.status} ${change.entity} ${change.title}`}
            checked={selected.has(changeKey(index))}
            onChange={() => setSelected(toggleChange(selected, index, requires))}>
            <Change change={change} />
          </Choice>
        ))}
        {sideEffectCount > 0 && (
          <details style={{ paddingTop: 12, borderTop: '1px solid #e6e8eb' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
              <Icon name="warning sign" color="orange" />
              Applying also affects {sideEffectCount} other item{sideEffectCount === 1 ? '' : 's'}
            </summary>
            <p style={{ marginTop: 8 }}>
              These differences come from converting the diagram to LinkML and back, not from the requested operation.
            </p>
            {schemaSideEffects.length > 0 && <Fields fields={schemaSideEffects} />}
            {sideEffects.map((change, index) => <Change key={index} change={change} />)}
          </details>
        )}
      </Modal.Content>
      <Modal.Actions style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        <Button content="Discard" onClick={onClose} style={{ marginRight: 'auto' }} />
        <Button basic color="green" content={`Apply selected (${selected.size})`} disabled={!selected.size}
          onClick={() => apply(selected)} />
        <Button positive size="large" icon="checkmark" labelPosition="right" content="Apply all" onClick={() => apply()} />
      </Modal.Actions>
    </Modal>
  );
};
