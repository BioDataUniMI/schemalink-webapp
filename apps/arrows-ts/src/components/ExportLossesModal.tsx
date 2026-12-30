import React from 'react';
import { Button, List, Modal } from 'semantic-ui-react';
import { ExportLoss } from '../utils/exportLosses';

const MAX_ENTRIES = 5;

interface ExportLossesModalProps {
  format: string;
  losses: ExportLoss[];
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asked before a download, when the format cannot hold everything that is in the schema. */
const ExportLossesModal = ({ format, losses, onCancel, onConfirm }: ExportLossesModalProps) => (
  <Modal size="small" open onClose={onCancel}>
    <Modal.Header>Not included in {format}</Modal.Header>
    <Modal.Content scrolling>
      <p>Your schema has features that the {format} export does not support. To keep everything, export it as JSON.</p>
      <List divided relaxed>
        {losses.map(({ feature, where }) => (
          <List.Item key={feature}>
            <List.Header>{feature}</List.Header>
            {where.length > 0 && (
              <List.Description style={{ overflowWrap: 'anywhere' }}>
                {where.slice(0, MAX_ENTRIES).join(', ')}
                {where.length > MAX_ENTRIES && ` and ${where.length - MAX_ENTRIES} more`}
              </List.Description>
            )}
          </List.Item>
        ))}
      </List>
    </Modal.Content>
    <Modal.Actions>
      <Button onClick={onCancel} content="Cancel" />
      <Button primary onClick={onConfirm} content="Export anyway" />
    </Modal.Actions>
  </Modal>
);

export default ExportLossesModal;
