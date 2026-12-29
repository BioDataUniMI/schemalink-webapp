import React, { Component } from 'react';
import { Button, Modal, Table, Checkbox } from 'semantic-ui-react';
import formatDistanceToNow from 'date-fns/formatDistanceToNow';
import { groupByName } from '../utils/recentSchemas';

class LocalStoragePickerModal extends Component {
  constructor(props) {
    super(props);
    this.state = { fileId: null, selectedIds: new Set(), expanded: new Set() };
  }

  onCancel = () => {
    this.props.onCancel();
  };

  onClickRow = (fileId) => {
    this.setState({ fileId });
  };

  onToggleSelect = (fileId) => {
    const next = new Set(this.state.selectedIds);
    if (next.has(fileId)) next.delete(fileId);
    else next.add(fileId);
    this.setState({ selectedIds: next });
  };

  onToggleSelectAll = () => {
    const allIds = this.props.recentStorage.map((e) => e.fileId);
    const allSelected = this.state.selectedIds.size === allIds.length;
    this.setState({ selectedIds: allSelected ? new Set() : new Set(allIds) });
  };

  onToggleVersions = (fileId) => {
    const expanded = new Set(this.state.expanded);
    if (!expanded.delete(fileId)) expanded.add(fileId);
    this.setState({ expanded });
  };

  render() {
    const groups = groupByName(this.props.recentStorage);
    const earlier = groups.flatMap(([, ...copies]) => copies.map(({ fileId }) => fileId));
    const row = (entry, copies = []) => (
      <Table.Row
        key={entry.fileId}
        active={this.state.fileId === entry.fileId}
        onClick={() => this.onClickRow(entry.fileId)}
      >
        <Table.Cell collapsing onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={this.state.selectedIds.has(entry.fileId)}
            onChange={() => this.onToggleSelect(entry.fileId)}
          />
        </Table.Cell>
        <Table.Cell>
          {entry.diagramName}
          {copies.length > 0 && (
            <Button
              basic
              size="mini"
              style={{ marginLeft: 10 }}
              aria-expanded={this.state.expanded.has(entry.fileId)}
              icon={this.state.expanded.has(entry.fileId) ? 'angle up' : 'angle down'}
              content={`${copies.length} earlier ${copies.length === 1 ? 'copy' : 'copies'}`}
              onClick={(e) => {
                e.stopPropagation();
                this.onToggleVersions(entry.fileId);
              }}
            />
          )}
        </Table.Cell>
        <Table.Cell>
          {formatDistanceToNow(entry.timestamp, { addSuffix: true })}
        </Table.Cell>
      </Table.Row>
    );
    // A selected copy stays visible, so that nothing hidden is deleted.
    const rows = groups.flatMap(([latest, ...copies]) => [
      row(latest, copies),
      ...copies
        .filter(({ fileId }) => this.state.expanded.has(latest.fileId) || this.state.selectedIds.has(fileId))
        .map((copy) => row(copy)),
    ]);

    // Determine button states based on selection rules
    const hasSelectedCheckboxes = this.state.selectedIds.size > 0;
    const hasMultipleSelected = this.state.selectedIds.size > 1;
    const hasRowSelected = this.state.fileId !== null;
    const hasAnySelection = hasSelectedCheckboxes || hasRowSelected;

    // Delete button should be enabled if there are selected checkboxes OR a selected row
    const deleteEnabled = hasAnySelection;
    
    // Open button should be disabled if multiple checkboxes are selected
    const openDisabled = hasMultipleSelected || (!hasSelectedCheckboxes && !hasRowSelected);

    return (
      <Modal size="medium" centered={false} open={true} onClose={this.onCancel}>
        <Modal.Header>Open schema from Web Browser local storage</Modal.Header>
        <Modal.Content scrolling>
          <Table selectable>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell collapsing>
                  <Checkbox
                    checked={
                      this.state.selectedIds.size > 0 &&
                      this.state.selectedIds.size === this.props.recentStorage.length
                    }
                    indeterminate={
                      this.state.selectedIds.size > 0 &&
                      this.state.selectedIds.size < this.props.recentStorage.length
                    }
                    onChange={this.onToggleSelectAll}
                  />
                </Table.HeaderCell>
                <Table.HeaderCell>Name</Table.HeaderCell>
                <Table.HeaderCell>Last accessed</Table.HeaderCell>
              </Table.Row>
            </Table.Header>

            <Table.Body>{rows}</Table.Body>
          </Table>
        </Modal.Content>
        <Modal.Actions>
          {earlier.length > 0 && (
            <Button
              basic
              floated="left"
              title="Select every copy except the latest of each schema. Nothing is deleted until you press Delete."
              content={`Select ${earlier.length} earlier ${earlier.length === 1 ? 'copy' : 'copies'}`}
              onClick={() => this.setState({ selectedIds: new Set(earlier), fileId: null })}
            />
          )}
          <Button onClick={this.onCancel} content="Cancel" />
          <Button
            negative
            disabled={!deleteEnabled}
            onClick={() => {
              // If checkboxes are selected, delete those; otherwise delete the selected row
              if (hasSelectedCheckboxes) {
                const ids = Array.from(this.state.selectedIds);
                const confirmed = window.confirm(
                  `Delete ${ids.length} schema${ids.length > 1 ? 's' : ''}? This operation is irreversible.`
                );
                if (!confirmed) return;
                this.props.onDeleteMany(ids);
                this.setState({ selectedIds: new Set(), fileId: null });
              } else if (hasRowSelected) {
                const fileId = this.state.fileId;
                const confirmed = window.confirm('Would you like to delete this schema? This operation is irreversible.');
                if (!confirmed) return;
                this.props.onDelete(fileId);
                this.setState({ fileId: null });
              }
            }}
            content="Delete"
          />
          <Button
            primary
            disabled={openDisabled}
            onClick={() => {
              // If a single checkbox is selected, open that; otherwise open the selected row
              if (this.state.selectedIds.size === 1) {
                const fileId = Array.from(this.state.selectedIds)[0];
                this.props.onPick(fileId);
              } else if (hasRowSelected) {
                this.props.onPick(this.state.fileId);
              }
            }}
            content="Open"
          />
        </Modal.Actions>
      </Modal>
    );
  }
}

export default LocalStoragePickerModal;
