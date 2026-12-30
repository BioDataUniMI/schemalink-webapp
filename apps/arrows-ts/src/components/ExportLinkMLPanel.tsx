import React, { Component } from 'react';
import { Form, Icon, TextArea } from 'semantic-ui-react';
import { Base64 } from 'js-base64';
import { genPydantic } from '@neo4j-arrows/api';
import { downloadFile } from '../utils/downloadFile';

interface ExportLinkMLPanelProps {
  diagramName: string;
  linkMLString: string;
  /** Runs the download, after the user has seen what it leaves out. */
  onExport: (download: () => void) => void;
}

class ExportLinkMLPanel extends Component<ExportLinkMLPanelProps> {
  render() {
    const { diagramName, linkMLString, onExport } = this.props;
    const handleDownloadPydantic = async () => {
      const blob = await genPydantic(
        linkMLString,
        import.meta.env.VITE_GEN_PYDANTIC_ENDPOINT
      );
      const url = window.URL.createObjectURL(blob);
      downloadFile(url, diagramName + '.py');
    };

    const dataUrl =
      'data:application/yaml;base64,' + Base64.encode(linkMLString);

    return (
      <Form>
        <Form.Field>
          <button
            type="button"
            className="ui button"
            onClick={() => onExport(() => downloadFile(dataUrl, diagramName + '.yaml'))}
          >
            <Icon name="download" />
            Download
          </button>
          <button type="button" className="ui button" onClick={() => onExport(handleDownloadPydantic)}>
            <Icon name="download" />
            Download Pydantic
          </button>
        </Form.Field>
        <TextArea
          style={{
            height: 500,
            fontFamily: 'monospace',
          }}
          value={linkMLString}
        />
      </Form>
    );
  }
}

export default ExportLinkMLPanel;
