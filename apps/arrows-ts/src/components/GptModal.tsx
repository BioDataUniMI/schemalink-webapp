import React, { useState } from 'react';
import {
  Button,
  Form,
  Modal,
  ModalActions,
  ModalContent,
  TextArea,
} from 'semantic-ui-react';
import { ArrowsState } from '../reducers';
import { Dispatch } from 'redux';
import { connect } from 'react-redux';
import { hideGptModal } from '../actions/applicationDialogs';
import { ImageInfo } from '@neo4j-arrows/graphics';
import { CommandKind, Graph, Node, Ontology, Relationship, SchemaProperties } from '@neo4j-arrows/model';
import { SCHEMA_NAME, SchemaEditCallback, SchemaPreview } from '../utils/schemaPreview';
import { InvalidProposal, Proposal, proposeChanges } from '../utils/schemaProposal';
import { AiProgress } from './AiProgress';
import { SchemaPreviewModal } from './SchemaPreviewModal';

export interface GptModalProps {
  onClose: () => void;
  open: boolean;
  startingPrompt: string;
  callback?: SchemaEditCallback;
  userData: { username: string };
  operationName?: string;
  cachedImages: Record<string, ImageInfo>;
}

export type Callback = SchemaEditCallback;

export const getReadableRelationshipNames = (nodes: Node[], relationships: Relationship[]) => {
  return relationships.map((rel) => {
    const fromNode = nodes.find((n) => n.id === rel.fromId);
    const toNode = nodes.find((n) => n.id === rel.toId);
    const subject = fromNode?.caption || 'Unknown';
    const object = toNode?.caption || 'Unknown';
    return `${subject}${rel.type.charAt(0).toUpperCase() + rel.type.slice(1)}${object}`;
  });
};

export type ImportGraph = (
  graph: Graph,
  schemaProperties?: SchemaProperties & Pick<Graph, 'style'>
) => void;

// Resolves to a preview: the diagram changes only when its apply() is called.
export const defaultCallbackFactory = (
  kind: CommandKind | 'Generate',
  ontologies: Ontology[],
  graph: Graph,
  separation: number,
  clearGraph: () => void,
  importNodesAndRelationships: ImportGraph,
  renameDiagram: (diagramName: string) => void,
  nodes: Node[],
  relationships: Relationship[],
  diagramName: string
): Callback => {
  return async (text) => {
    let proposal: Proposal;
    try {
      proposal = await proposeChanges(text, { kind, graph, diagramName, ontologies, separation, nodes, relationships });
    } catch (error) {
      if (error instanceof InvalidProposal) window.alert('The response could not be applied. Your schema has been preserved.');
      throw error;
    }
    const { after, diagramName: newName, renamed, changed, ...differences } = proposal;
    if (!changed) {
      window.alert('This operation did not change the schema. Try editing the diagram manually or running another intelligent operation.');
      return;
    }
    return {
      ...differences,
      before: graph,
      after,
      diagramName: renamed,
      apply: (selected) => {
        const result = selected ? differences.merge(selected) : after;
        clearGraph();
        // Rename first: the import schedules a save with the name current at that time.
        renameDiagram(!selected || selected.has(SCHEMA_NAME) ? newName : diagramName);
        const { nodes, relationships, ...schemaProperties } = result;
        importNodesAndRelationships(result, schemaProperties);
      },
    };
  };
};

export const GptModal = ({
  onClose,
  open,
  startingPrompt,
  callback,
  userData,
  operationName,
  cachedImages,
}: GptModalProps) => {
  const [state, setState] = useState<{ prompt: string; loading: boolean; preview?: SchemaPreview }>({
    prompt: '',
    loading: false,
  });

  const close = () => {
    setState({ prompt: '', loading: false });
    onClose();
  };

  const onClick = async () => {
    setState({ ...state, loading: true });
    let preview: SchemaPreview | undefined;

    try {
      if (callback) {
        preview = (await callback(state.prompt.trim() || startingPrompt)) || undefined;
        if (preview) setState({ prompt: '', loading: false, preview });
      }

      // The request has been used even if its result is then discarded.

      console.log('User operation:', operationName);

      await fetch(`${import.meta.env.VITE_USER_OPERATION_ENDPOINT}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: userData.username,
          operationName: operationName || 'Generate',
        })
      })
        .then(res => res.json())
        .then(data => {
          if (data.thresholdReached) {
            alert(`You have ${data.data.policyThreshold} operations remaining under the '${data.data.policyName}' policy. Once you reach ${data.data.policyMaxAccess} operations, your subscription will expire.`);
          }
        });
    } catch (error) {
      console.error('Error during /api/user-operation/:', error);
    } finally {
      // With a preview, the user closes the dialog by applying or discarding it.
      if (!preview) close();
    }
  };

  if (open && state.preview) {
    return <SchemaPreviewModal preview={state.preview} cachedImages={cachedImages} onClose={close} />;
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!state.loading) {
          onClose();
        }
      }}
      closeOnDimmerClick={false}
      closeOnEscape={false}
    >
<ModalContent>
  <Form>
    <TextArea
      disabled={state.loading}
      style={{
        fontFamily: 'monospace',
        minHeight: 200,
      }}
      placeholder={operationName && operationName !== 'Generate'
        ? 'Describe how to edit the current schema…'
        : 'Generate a LinkML schema that deals with…'}
      value={state.prompt || startingPrompt || ''}
      onChange={(event) =>
        setState({ ...state, prompt: event.target.value })
      }
    />
  </Form>
  {state.loading && <AiProgress kind={operationName || 'Generate'} />}
</ModalContent>

      <ModalActions>
        <Button
          content="Cancel"
          color="black"
          onClick={onClose}
          disabled={state.loading}
        />
        <Button
          content="Run"
          labelPosition="right"
          icon="checkmark"
          onClick={onClick}
          positive
          disabled={state.loading || !callback || !(state.prompt || startingPrompt || '').trim()}
        />
      </ModalActions>
    </Modal>
  );
};

const mapStateToProps = (state: ArrowsState) => {
  return {
    ...state.applicationDialogs.gptModal,
    userData: state.applicationDialogs.userData,
    operationName: state.applicationDialogs.gptModal.operationName,
    cachedImages: state.cachedImages,
  };
};

const mapDispatchToProps = (dispatch: Dispatch) => {
  return {
    onClose: () => {
      dispatch(hideGptModal());
    },
  };
};

export default connect(mapStateToProps, mapDispatchToProps)(GptModal);
