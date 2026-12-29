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
import { generate } from '@neo4j-arrows/api';
import { LinkML, LinkMLGraph, toAttributeName, toClassName, toGraph, toRelationshipClassNameFactory, SpiresType, toYaml, fromGraph } from '@neo4j-arrows/linkml';
import yaml from 'js-yaml';
import { ImageInfo } from '@neo4j-arrows/graphics';
import { Attribute, CollectionType, Graph, Ontology, Point, Node, Relationship, RelationshipType, SchemaProperties, CommandKind } from '@neo4j-arrows/model';
import { SCHEMA_NAME, SchemaEditCallback, SchemaPreview, previewChanges } from '../utils/schemaPreview';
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

// The LinkML export writes this sentence when a relationship has no description.
const GENERATED_DESCRIPTION = /^A triple where the subject is a .+ and where the object is a .+\.$/;

// LinkML cannot express sets or unique attributes, so recover them from the canvas.
const restoreAttributes = (
  imported: Record<string, Attribute>,
  original: Record<string, Attribute> = {}
): Record<string, Attribute> =>
  Object.fromEntries(
    Object.entries(imported).map(([name, attribute]) => {
      const source = Object.entries(original).find(([key]) => toAttributeName(key) === name)?.[1];
      return [name, {
        ...attribute,
        ...(source?.unique ? { unique: true } : {}),
        ...(source?.collectionType === CollectionType.SET && attribute.collectionType === CollectionType.LIST
          ? { collectionType: CollectionType.SET }
          : {}),
      }];
    })
  );

// These operations reason about ancestors. The LinkML export leaves out exclusive inheritance, so send it
// as plain: toCanvasGraph restores the kind of the links that are still there.
const NEEDS_ANCESTORS = [CommandKind.FixInconsistencies, CommandKind.MergeEquivalentClasses, CommandKind.SpecializeClassOntology];

const withPlainInheritance = (graph: Graph): Graph => ({
  ...graph,
  relationships: graph.relationships.map((relationship) =>
    relationship.relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE
      ? { ...relationship, relationshipType: RelationshipType.INHERITANCE }
      : relationship
  ),
});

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
  const toRelationshipClassName = toRelationshipClassNameFactory(graph.nodes);
  return (text) => {
    const linkML = fromGraph(diagramName, graph, SpiresType.LINKML);
    const original = toYaml(linkML);
    const sent = kind !== 'Generate' && NEEDS_ANCESTORS.includes(kind)
      ? toYaml(fromGraph(diagramName, withPlainInheritance(graph), SpiresType.LINKML))
      : original;
    return generate(
      text,
      import.meta.env.VITE_OPENAI_GENERATE_ENDPOINT,
      kind === 'Generate' ? kind : CommandKind[kind],
      nodes.map(node => ({ ...node, caption: toClassName(node.caption) })),
      relationships.map(toRelationshipClassName),
      sent
    ).then((returnedSchema) => {
      const parseGraph = (text: string) => {
        const schema = yaml.load(text) as LinkML;
        if (!schema?.classes || typeof schema.classes !== 'object' || Array.isArray(schema.classes)) {
          throw new Error('Missing LinkML classes');
        }
        return { schema, graph: toGraph(schema, ontologies) };
      };
      const captions = new Map(graph.nodes.map(({ id, caption }) => [id, toClassName(caption)]));
      const isAssociation = ({ relationshipType }: Pick<Relationship, 'relationshipType'>) =>
        relationshipType === RelationshipType.ASSOCIATION;
      const baseline = parseGraph(original).graph;
      // Attributes moved to a new superclass still carry details that LinkML omits.
      const moveAttributes = (nodes: Node[], relationships: Pick<Relationship, 'fromId' | 'toId' | 'relationshipType'>[]): Node[] => {
        const find = <T extends { caption: string }>(items: T[], caption: string) =>
          items.find((item) => toClassName(item.caption) === caption);
        const result = new Map(nodes.map((node) => [node.id, node]));
        nodes.filter(({ caption }) => !find(graph.nodes, caption)).forEach((parent) => {
          const children = relationships
            .filter((r) => !isAssociation(r) && r.toId === parent.id)
            .flatMap(({ fromId }) => nodes.filter(({ id }) => id === fromId))
            .filter(({ caption }) => find(graph.nodes, caption));
          if (!children.length) return;
          const properties = { ...parent.properties };
          Object.keys(properties).forEach((name) => {
            const owners = children.flatMap((child) => {
              const source = find(graph.nodes, child.caption);
              const attribute = restoreAttributes(find(baseline.nodes, child.caption)?.properties ?? {}, source?.properties)[name];
              return attribute && !child.properties[name] ? [{ child, source, attribute }] : [];
            });
            if (!owners.length) return;
            const unique = owners.every(({ attribute }) => attribute.unique);
            const set = owners.every(({ attribute }) => attribute.collectionType === CollectionType.SET);
            properties[name] = {
              ...properties[name],
              ...(unique ? { unique } : {}),
              ...(set ? { collectionType: CollectionType.SET } : {}),
            };
            owners.forEach(({ child, source, attribute }) => {
              // Keep a redefinition where the class has a rule of its own.
              const constrained = source?.constraints?.some((c) => 'on' in c && toAttributeName(c.on) === name);
              if (!constrained && !!attribute.unique === unique) return;
              const current = result.get(child.id) as Node;
              result.set(child.id, { ...current, properties: { ...current.properties, [name]: attribute } });
            });
          });
          // Place the superclass above its subclasses, where there is room.
          const xs = children.map(({ position }) => position.x);
          const x = (Math.min(...xs) + Math.max(...xs)) / 2;
          let y = Math.min(...children.map(({ position }) => position.y)) - separation;
          while ([...result.values()].some(({ id, position }) =>
            id !== parent.id && Math.hypot(position.x - x, position.y - y) < separation / 2
          )) y -= separation;
          result.set(parent.id, { ...(result.get(parent.id) as Node), properties, position: new Point(x, y) });
        });
        return [...result.values()];
      };
      // Keep canvas details that LinkML does not carry, such as positions.
      const toCanvasGraph = (imported: LinkMLGraph): Graph => {
        const nodes = moveAttributes(imported.nodes.map((node, index) => {
          const source = graph.nodes.find((n) => toClassName(n.caption) === node.caption);
          return {
            position: new Point(
              separation * Math.cos(360 * index),
              separation * Math.sin(360 * index)
            ),
            style: {},
            ...source,
            ...node,
            properties: restoreAttributes(node.properties, source?.properties),
          };
        }), imported.relationships);
        const importedCaptions = new Map(nodes.map(({ id, caption }) => [id, caption]));
        const importedRelationships: Relationship[] = imported.relationships
          .filter(({ fromId, toId }) => importedCaptions.has(fromId) && importedCaptions.has(toId))
          .map((relationship) => {
            const source = graph.relationships.find((r) =>
              isAssociation(r) === isAssociation(relationship) &&
              (r.type || '') === (relationship.type || '') &&
              captions.get(r.fromId) === importedCaptions.get(relationship.fromId) &&
              captions.get(r.toId) === importedCaptions.get(relationship.toId)
            );
            return {
              style: {},
              ...source,
              ...relationship,
              // Adding plain inheritance must not weaken an exclusive one.
              relationshipType: source?.relationshipType ?? relationship.relationshipType,
              description: !source?.description && GENERATED_DESCRIPTION.test(relationship.description)
                ? ''
                : relationship.description,
              properties: restoreAttributes(relationship.properties, source?.properties),
            };
          });
        // The LinkML export leaves out exclusive inheritance: the model never sees it.
        const nodeIds = new Map(nodes.map(({ id, caption }) => [caption, id]));
        const exclusive = graph.relationships
          .filter(({ relationshipType }) => relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE)
          .flatMap((relationship) => {
            const fromId = nodeIds.get(captions.get(relationship.fromId) ?? '');
            const toId = nodeIds.get(captions.get(relationship.toId) ?? '');
            const exists = importedRelationships.some((r) =>
              !isAssociation(r) && r.fromId === fromId && r.toId === toId
            );
            return fromId && toId && !exists
              ? [{ ...relationship, id: `exclusive-${relationship.id}`, fromId, toId }]
              : [];
          });
        return {
          nodes,
          relationships: [...importedRelationships, ...exclusive],
          description: imported.description || graph.description,
          license: (imported.license as Graph['license']) || graph.license,
          nerGuidelines: imported.nerGuidelines || graph.nerGuidelines,
          reGuidelines: imported.reGuidelines || graph.reGuidelines,
          graphTypeMode: graph.graphTypeMode,
          style: graph.style,
        };
      };
      let result: ReturnType<typeof parseGraph>;
      let after: Graph;
      let differences: ReturnType<typeof previewChanges>;
      let newName: string;
      try {
        result = parseGraph(returnedSchema);
        if (baseline.nodes.length && !result.graph.nodes.length) {
          throw new Error('Empty graph returned');
        }
        after = toCanvasGraph(result.graph);
        differences = previewChanges(graph, toCanvasGraph(baseline), after);
        newName = result.schema.title || diagramName;
        if (!differences.changes.length && !differences.schemaChanges.length && newName === diagramName) {
          window.alert('This operation did not change the schema. Try editing the diagram manually or running another intelligent operation.');
          return;
        }
      } catch (error) {
        window.alert('The response could not be applied. Your schema has been preserved.');
        throw error;
      }
      return {
        ...differences,
        before: graph,
        after,
        diagramName: newName === diagramName ? undefined : { before: diagramName, after: newName },
        apply: (selected) => {
          const result = selected ? differences.merge(selected) : after;
          clearGraph();
          // Rename first: the import schedules a save with the name current at that time.
          renameDiagram(!selected || selected.has(SCHEMA_NAME) ? newName : diagramName);
          const { nodes, relationships, ...schemaProperties } = result;
          importNodesAndRelationships(result, schemaProperties);
        },
      };
    });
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
  <Form loading={state.loading}>
    <TextArea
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
