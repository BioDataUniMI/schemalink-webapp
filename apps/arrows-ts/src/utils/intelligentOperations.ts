import { useState } from 'react';
import { useDispatch, useStore } from 'react-redux';
import { toClassName, toRelationshipClassNameFactory } from '@neo4j-arrows/linkml';
import { CommandKind, Entity, Graph, Node, Relationship, computePrompt } from '@neo4j-arrows/model';
import { showGptModal } from '../actions/applicationDialogs';
import { renameDiagram } from '../actions/diagramName';
import { importNodesAndRelationships } from '../actions/graph';
import { nodeSeparation } from '../actions/import';
import { clearGraph } from '../actions/storage';
import { defaultCallbackFactory } from '../components/GptModal';
import { ArrowsState } from '../reducers';
import { getPresentGraph } from '../selectors';
import { CheckTarget, Finding, correctionPrompt } from './schemaChecks';

const post = (url: string, body: object) => fetch(url, {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Why the user cannot run this operation. Empty if they can. */
export const operationDenied = async (username: string | undefined, operation: string): Promise<string> => {
  if (!username) return 'Sign in to request intelligent operations.';
  try {
    const response = await post(import.meta.env.VITE_CAN_PERFORM_OPERATION_ENDPOINT, { username, operation });
    const result = await response.json();
    return response.ok && result.allowed === true ? '' : result.reason || 'This operation is unavailable for your account.';
  } catch {
    return 'Could not check your permissions. Try again.';
  }
};

/** Whether the use of an operation was recorded. */
export const recordOperation = async (username: string, operation: string): Promise<boolean> => {
  try {
    return (await post(import.meta.env.VITE_USER_OPERATION_ENDPOINT, { username, operationName: operation })).ok;
  } catch {
    return false;
  }
};

/** The request that the context menu would propose for this operation. */
export const defaultPrompt = (kind: CommandKind, graph: Graph, nodes: Node[], relationships: Relationship[]) =>
  computePrompt({
    kind,
    nodes: nodes.map(({ caption }) => toClassName(caption)),
    relationships: relationships.map(toRelationshipClassNameFactory(graph.nodes)),
  } as any);

/** Open the dialog that runs an operation on the current schema and previews its changes. */
export const useIntelligentOperation = () => {
  const dispatch = useDispatch();
  const store = useStore<ArrowsState>();
  return (kind: CommandKind, prompt: string, nodes: Node[] = [], relationships: Relationship[] = []) => {
    const state = store.getState();
    const callback = defaultCallbackFactory(
      kind,
      state.ontologies.ontologies,
      getPresentGraph(state),
      nodeSeparation(state),
      () => { dispatch(clearGraph()); },
      (...args) => dispatch(importNodesAndRelationships(...args) as any),
      (name) => dispatch(renameDiagram(name)),
      nodes,
      relationships,
      state.diagramName
    );
    dispatch(showGptModal(callback, prompt, CommandKind[kind]));
  };
};

const COMPARISONS = [CommandKind.FixInconsistencies, CommandKind.MergeEquivalentClasses, CommandKind.SuggestRelationships, CommandKind.ExtractSuperclass];
const EXPLAINED = [CommandKind.SuggestRelationships, CommandKind.AddParentClass, CommandKind.AddClassAssociatedToClass, CommandKind.AddAttributesToClass, CommandKind.ExtractSuperclass];

export const selectedEntries = (graph: Graph, entity?: CheckTarget, related: string[] = []) => {
  const involved = <T extends Entity>(entries: T[], kind: CheckTarget['kind']) =>
    entries.filter(({ id }) => entity && entity.kind !== 'schema' && entity.kind === kind && [entity.id, ...related].includes(id));
  return { nodes: involved(graph.nodes, 'class'), relationships: involved(graph.relationships, 'relationship') };
};

/** What to ask to solve a problem with one of its operations, and the entries that the operation is about. */
export const solvingRequest = (graph: Graph, finding: Finding, kind: CommandKind) => {
  const { entity, monitorKey, message } = finding;
  // Only these operations are about more entries
  const related = COMPARISONS.includes(kind) ? finding.related : undefined;
  const { nodes, relationships } = selectedEntries(graph, entity, related);
  if (kind === CommandKind.FixInconsistencies) {
    return { prompt: correctionPrompt({ findings: [{ ...finding, forModel: true }] }), nodes, relationships, related };
  }
  // What the finding asks for, which the request of the menu leaves to the model
  const hint = EXPLAINED.includes(kind) && message && monitorKey ? `\n\nThis is the reason of the request: ${message}` : '';
  // This operation keeps what the current guidelines require, unless it knows what is wrong.
  const problem = kind === CommandKind.GenerateSchemaGuidelines && monitorKey ? `\n\nReplace what causes this problem: ${message}` : '';
  return { prompt: defaultPrompt(kind, graph, nodes, relationships) + hint + problem, nodes, relationships, related };
};

/** Start the operations that solve a problem of the schema. They resolve to why they cannot start, or to nothing. */
export const useSolveFinding = () => {
  const store = useStore<ArrowsState>();
  const openOperation = useIntelligentOperation();
  const [starting, setStarting] = useState(false);

  const start = async (kind: CommandKind, prompt: string, entity?: CheckTarget, related?: string[]) => {
    setStarting(true);
    const denied = await operationDenied(store.getState().applicationDialogs.userData?.username, CommandKind[kind]);
    setStarting(false);
    if (denied) return denied;
    const { nodes, relationships } = selectedEntries(getPresentGraph(store.getState()), entity, related);
    openOperation(kind, prompt, nodes, relationships);
    return '';
  };

  const solve = (finding: Finding, kind: CommandKind) => {
    const { prompt, related } = solvingRequest(getPresentGraph(store.getState()), finding, kind);
    return start(kind, prompt, finding.entity, related);
  };

  return { start, solve, starting };
};
