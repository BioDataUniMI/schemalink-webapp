import React, { Component } from 'react';
import { Form, Icon, TextArea } from 'semantic-ui-react';
import { Base64 } from 'js-base64';
import { downloadFile } from '../utils/downloadFile';

interface ExportPgSchemaPanelProps {
  diagramName: string;
  pgSchemaString: string;
  /** Runs the download, after the user has seen what it leaves out. */
  onExport: (download: () => void) => void;
}

class ExportPgSchemaPanel extends Component<ExportPgSchemaPanelProps> {
  render() {
    const { diagramName, pgSchemaString, onExport } = this.props;

    const dataUrl =
      'data:text/plain;base64,' + Base64.encode(pgSchemaString);

    return (
      <Form>
        <Form.Field>
          <button
            type="button"
            className="ui button"
            onClick={() => onExport(() => downloadFile(dataUrl, diagramName + '.pgs'))}
          >
            <Icon name="download" />
            Download
          </button>
        </Form.Field>
        <TextArea
          style={{
            height: 500,
            fontFamily: 'monospace',
          }}
          value={pgSchemaString}
        />
      </Form>
    );
  }
}

export default ExportPgSchemaPanel;
