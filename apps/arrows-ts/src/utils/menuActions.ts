import { CommandKind, Graph, Node, Relationship, RelationshipType } from '@neo4j-arrows/model';
import { isUnnamed } from '../reducers/diagramName';

type Entry = Node | Relationship;

interface Content {
  // What the menu calls it
  name: string;
  has: (entry: Entry) => boolean;
  // Entries that cannot have it
  excludes?: (entry: Entry) => boolean;
  // There can be only one, so what exists can be corrected but not added again
  single?: boolean;
}

const filled = (text?: string) => !!text?.trim();
const attributes = (entry: Entry) => Object.values(entry.properties ?? {});

const DESCRIPTION: Content = { name: 'description', has: ({ description }) => filled(description), single: true };
const GUIDELINES: Content = {
  name: 'extraction guidelines', has: ({ ieGuidelines }) => filled(ieGuidelines), single: true,
  excludes: (entry) => !!(entry as { abstract?: boolean }).abstract,
};
const EXAMPLES: Content = { name: 'examples', has: ({ examples }) => !!examples?.length };
const ONTOLOGIES: Content = { name: 'ontologies', has: ({ ontologies }) => !!ontologies?.length };
const ATTRIBUTES: Content = { name: 'attributes', has: (entry) => attributes(entry).length > 0 };
const ATTRIBUTE_DESCRIPTIONS: Content = {
  name: 'descriptions of attributes', has: (entry) => attributes(entry).some(({ description }) => filled(description)),
};

const ADDS: Partial<Record<CommandKind, Content>> = {
  [CommandKind.AnnotateClassDescription]: DESCRIPTION,
  [CommandKind.AnnotateRelationshipDescription]: DESCRIPTION,
  [CommandKind.AnnotateSubschemaDescription]: DESCRIPTION,
  [CommandKind.GenerateClassGuidelines]: GUIDELINES,
  [CommandKind.GenerateRelationshipGuidelines]: GUIDELINES,
  [CommandKind.GenerateSubschemaGuidelines]: GUIDELINES,
};

const FIXES: Partial<Record<CommandKind, Content>> = {
  [CommandKind.FixClassDescription]: DESCRIPTION,
  [CommandKind.FixRelationshipDescription]: DESCRIPTION,
  [CommandKind.FixClassesAndAssociationsDescription]: DESCRIPTION,
  [CommandKind.GenerateClassGuidelines]: GUIDELINES,
  [CommandKind.GenerateRelationshipGuidelines]: GUIDELINES,
  [CommandKind.GenerateSubschemaGuidelines]: GUIDELINES,
  [CommandKind.FixClassExample]: EXAMPLES,
  [CommandKind.FixRelationshipExample]: EXAMPLES,
  [CommandKind.FixSubschemaExample]: EXAMPLES,
  [CommandKind.FixClassOntology]: ONTOLOGIES,
  [CommandKind.FixRelationshipOntology]: ONTOLOGIES,
  [CommandKind.FixSubschemaOntology]: ONTOLOGIES,
  [CommandKind.FixClassAttributesName]: ATTRIBUTES,
  [CommandKind.FixClassAttributesType]: ATTRIBUTES,
  [CommandKind.FixRelationshipAttributesName]: ATTRIBUTES,
  [CommandKind.FixRelationshipAttributesType]: ATTRIBUTES,
  [CommandKind.FixClassAttributesDescription]: ATTRIBUTE_DESCRIPTIONS,
  [CommandKind.FixRelationshipAttributesDescription]: ATTRIBUTE_DESCRIPTIONS,
};

const isAre = (name: string) => (name.endsWith('s') ? 'are' : 'is');

/** Why the whole schema does not need this operation, or cannot have it. */
const schemaReason = (fixes: boolean, kind: CommandKind, graph: Graph, schemaName: string): string | undefined => {
  if (kind === CommandKind.SuggestSchemaName) {
    if (isUnnamed(schemaName)) return fixes ? 'The schema has no name to correct: add it first.' : undefined;
    return fixes ? undefined : 'The schema has a name already: use Fix to change it.';
  }
  const isDescription = kind === CommandKind.AnnotateSchemaDescription;
  if (!isDescription && kind !== CommandKind.GenerateSchemaGuidelines) return undefined;
  const name = isDescription ? 'description' : 'extraction guidelines';
  const texts = isDescription ? [graph.description] : [graph.nerGuidelines, graph.reGuidelines];
  if (fixes) return texts.some(filled) ? undefined : `There ${isAre(name)} no ${name} to correct: add ${isDescription ? 'it' : 'them'} first.`;
  return texts.every(filled) ? `The ${name} ${isAre(name)} already there: use Fix to change ${isDescription ? 'it' : 'them'}.` : undefined;
};

export interface MenuTarget {
  nodes: Node[];
  relationships: Relationship[];
  // Why the operation cannot start, if so
  unavailable?: string;
}

/**
 * The selected entries that an operation of the menu is for: it corrects only what exists, and writes a text only
 * where there is none, so that nothing is overwritten by mistake.
 */
export const menuTarget = (fixes: boolean, kind: CommandKind, graph: Graph, nodes: Node[], relationships: Relationship[], schemaName = ''): MenuTarget => {
  const all = { nodes, relationships };
  const reason = schemaReason(fixes, kind, graph, schemaName);
  if (reason) return { ...all, unavailable: reason };

  if (kind === CommandKind.AddAttributesDescription || kind === CommandKind.AddRelationshipAttributesDescription) {
    const known = [...nodes, ...relationships].flatMap(attributes);
    if (!known.length) return { ...all, unavailable: 'There are no attributes to describe: add them first.' };
    const described = known.every(({ description }) => filled(description));
    return described ? { ...all, unavailable: 'All the attributes have a description: use Fix to change them.' } : all;
  }

  const content = (fixes ? FIXES : ADDS)[kind];
  if (!content) return all;
  const { name, has, excludes, single } = content;
  const suitable = (entry: Entry) => !excludes?.(entry)
    && (!('relationshipType' in entry) || entry.relationshipType === RelationshipType.ASSOCIATION);
  const wanted = (entry: Entry) => suitable(entry) && has(entry) === fixes;
  const target = { nodes: nodes.filter(wanted), relationships: relationships.filter(wanted) };
  if (target.nodes.length + target.relationships.length) return target;
  const pronoun = isAre(name) === 'are' ? 'them' : 'it';
  if (![...nodes, ...relationships].some(suitable)) return { ...all, unavailable: `What you selected cannot have ${name === 'description' ? 'a description' : name}.` };
  return {
    ...all,
    unavailable: fixes
      ? `There ${isAre(name)} no ${name} to correct: add ${pronoun} first.`
      : `The ${name} ${isAre(name)} already there${single ? `: use Fix to change ${pronoun}` : ''}.`,
  };
};
