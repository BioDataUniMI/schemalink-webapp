import { Relationship } from '@neo4j-arrows/model';
import { load } from 'js-yaml';
import { Attribute, LinkML, SpiresCoreClasses } from './types';

const TERM_ID = /^[A-Za-z][\w.-]*:[\w.-]+$/;

/** How a predicate is written: the identifier of its ontology term, if it is known, and its name. */
export const predicateIdentifier = ({ type, term }: Relationship): Pick<Attribute, 'pattern' | 'equals_string'> => ({
  ...(term && term.label === type ? { pattern: term.id } : {}),
  equals_string: type,
});

/** The name and the term of a predicate. Older files have the name in the pattern. */
export const readPredicate = (attribute?: Attribute | string): Pick<Relationship, 'type' | 'term'> => {
  const { pattern, equals_string } = attribute && typeof attribute !== 'string' ? attribute : ({} as Attribute);
  const type = String(equals_string || pattern || '');
  return { type, ...(equals_string && pattern && TERM_ID.test(pattern) ? { term: { id: pattern, label: type } } : {}) };
};

/** The extraction engine reads the name of a relation from the pattern, and does not know equals_string. */
export const toEngineSchema = (text: string, write: (linkML: LinkML) => string): string => {
  let schema: LinkML;
  try {
    schema = load(text) as LinkML;
  } catch {
    return text; // The engine tells what is wrong
  }
  if (!schema?.classes || typeof schema.classes !== 'object') return text;
  let changed = false;
  Object.values(schema.classes).forEach((block) => {
    const id = block?.is_a === SpiresCoreClasses.RelationshipType ? block.attributes?.['id'] : undefined;
    if (!id || typeof id === 'string' || !id.equals_string) return;
    id.pattern = id.equals_string;
    delete id.equals_string;
    changed = true;
  });
  return changed ? write(schema) : text;
};
