import yaml from 'js-yaml';
import { LinkML, toGraph } from '@neo4j-arrows/linkml';
import { CollectionType, Graph, Node, Ontology, Point, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { SCHEMA_TEMPLATES } from '../data/schemaTemplates';

/** Schemas for the tests: those that the app offers as templates, and one with everything that is unusual but legitimate. */

export const ontology = (id: string): Ontology => ({ id, name: id.toUpperCase(), namespace: '', description: '', annotator: `sqlite:obo:${id}` }) as Ontology;
export const ONTOLOGIES = ['ncit', 'mondo', 'chebi', 'ro', 'hp', 'pr', 'so', 'go', 'uberon', 'cl', 'dron', 'mesh', 'pato', 'obi', 'ncbitaxon', 'rnao', 'maxo']
  .map(ontology);

type Attributes = Node['properties'];
export const attribute = (range = 'string', more: object = {}): Attributes[string] => ({ description: '', range, requiredType: RequiredType.OPTIONAL, ...more });

export const node = (id: string, caption: string, more: Partial<Node> = {}): Node => ({
  id, caption, entityType: 'node', description: `What a ${caption} is.`, position: new Point(0, 0), style: {}, properties: {}, ontologies: [], examples: [], ...more,
});
export const link = (id: string, fromId: string, type: string, toId: string, more: Partial<Relationship> = {}): Relationship => ({
  id, fromId, toId, type, entityType: 'relationship', relationshipType: RelationshipType.ASSOCIATION, description: `How it ${type}.`, style: {}, properties: {},
  ontologies: [], examples: [], ...more,
});
export const inheritance = (id: string, fromId: string, toId: string, exclusive = false): Relationship =>
  link(id, fromId, '', toId, { description: '', relationshipType: exclusive ? RelationshipType.EXCLUSIVE_INHERITANCE : RelationshipType.INHERITANCE });

const id = attribute('string', { requiredType: RequiredType.IDENTIFIER, description: 'Code of the record.' });

/** A hospital during an epidemic: deep and exclusive inheritance, parallel and reflexive relationships, accents, lists and constraints. */
export const hospital = (): Graph => ({
  style: {}, description: 'Patients of an epidemic, who cares for them and where.', license: 'https://creativecommons.org/licenses/by/4.0/',
  nerGuidelines: 'Ignore pronouns and generic words.\nExpand the abbreviations: "Pt." is a patient.', reGuidelines: 'Only relations that the text states.',
  nodes: [
    node('n0', 'Agent', { abstract: true, properties: { id } }),
    node('n1', 'Person', { ontologies: [ontology('ncit')], examples: ['Ada Rossi', "Seán O'Brien"], properties: {
      full_name: attribute('string', { requiredType: RequiredType.REQUIRED, description: 'Name: first, then "last".' }),
      'date of birth': attribute('date'), nicknames: attribute('string', { collectionType: CollectionType.LIST }),
      languages: attribute('string', { collectionType: CollectionType.SET, unique: true }),
    } }),
    node('n2', 'Patient', { properties: { admission_date: attribute('date'), age: attribute('integer') },
      constraints: [{ on: 'age', type: 'value', operator: '>=', value: 0 } as unknown as NonNullable<Node['constraints']>[number]] }),
    node('n3', 'Healthcare Professional', { abstract: true, properties: { licence_number: attribute() } }),
    node('n4', 'Physician', { examples: ['Dr. House, MD'], properties: { specialty: attribute() } }),
    node('n5', 'Nurse', { properties: { shift: attribute() } }),
    node('n6', 'Organization', { ontologies: [ontology('ncit')] }),
    node('n7', 'Hospital', { properties: { beds: attribute('integer'), città: attribute() } }),
    node('n8', 'Ward', { properties: { floor: attribute('integer') } }),
    node('n9', 'Disease', { ontologies: [ontology('mondo')], ieGuidelines: 'Only confirmed diagnoses: "suspected" ones are not mentions.', properties: { id } }),
    node('n10', 'COVID-19', { description: '', ontologies: [ontology('mondo'), ontology('ncit')] }),
    node('n11', 'Treatment', { properties: { id, dose_mg: attribute('float'), given_to: attribute('Patient') } }),
    node('n12', 'Extracorporeal Membrane Oxygenation Support Procedure Performed During Transport', { description: 'x'.repeat(900) }),
    node('n13', 'Symptom', { ontologies: [ontology('hp')], description: 'A sign: fever, cough # not a comment\n- nor a list' }),
  ],
  relationships: [
    inheritance('n20', 'n1', 'n0'), inheritance('n21', 'n6', 'n0'), inheritance('n22', 'n2', 'n1'), inheritance('n23', 'n3', 'n1'),
    inheritance('n24', 'n4', 'n3', true), inheritance('n25', 'n5', 'n3', true), inheritance('n26', 'n7', 'n6'), inheritance('n27', 'n10', 'n9'),
    inheritance('n28', 'n12', 'n11'),
    link('n30', 'n4', 'treats', 'n2', { source_minimum_cardinality: 1, source_maximum_cardinality: 'N', target_minimum_cardinality: 0, target_maximum_cardinality: 50 }),
    link('n31', 'n4', 'discharges', 'n2', { ieGuidelines: 'The text must give a date.', properties: { on: attribute('date'), reason: attribute('string', { description: 'Why.' }) } }),
    link('n32', 'n2', 'treated by', 'n4', { description: '' }),
    link('n33', 'n1', 'has contact with', 'n1', { ontologies: [ontology('ro')] }),
    link('n34', 'n7', 'has ward', 'n8', { source_minimum_cardinality: 1, source_maximum_cardinality: 1, target_minimum_cardinality: 1 }),
    link('n35', 'n8', 'part of', 'n7'), link('n36', 'n2', 'admitted to', 'n8'), link('n37', 'n2', 'diagnosed with', 'n9', { examples: ['Ada has flu'] }),
    link('n38', 'n9', 'has symptom', 'n13'), link('n39', 'n11', 'treats', 'n9'), link('n40', 'n5', 'administers', 'n11'), link('n41', 'n5', 'supervises', 'n5'),
  ],
}) as unknown as Graph;

export const template = (name: string): Graph => {
  const found = SCHEMA_TEMPLATES.find((item) => item.name === name);
  if (!found) throw new Error(`No template ${name}`);
  const { nodes, relationships, ...schema } = toGraph(yaml.load(found.yaml) as LinkML, ONTOLOGIES);
  return {
    style: {}, ...schema,
    nodes: nodes.map((item, index) => ({ style: {}, ...item, position: new Point(150 * (index % 8), 150 * Math.floor(index / 8)) })),
    relationships: relationships.map((item) => ({ style: {}, ...item })),
  } as unknown as Graph;
};

/** Every schema with its name, for describe.each. */
export const SCHEMAS: [string, () => Graph][] = [
  ['Hospital', hospital], ...SCHEMA_TEMPLATES.map(({ name }): [string, () => Graph] => [name, () => template(name)]),
];

/** A schema much larger than the usual ones: a hierarchy of departments, each with its own records. */
export const largeSchema = (size: number): Graph => ({
  style: {}, description: 'Records of the departments of a company.',
  nodes: Array.from({ length: size }, (_, index) => node(`n${index}`, `Department ${index}`, { properties: { [`code_${index}`]: attribute(), budget: attribute('float') } })),
  relationships: Array.from({ length: size - 1 }, (_, index) => [
    inheritance(`i${index}`, `n${index + 1}`, `n${Math.floor(index / 3)}`), link(`r${index}`, `n${index}`, 'reports to', `n${index + 1}`),
  ]).flat(),
}) as Graph;

/** The same choices at every run. */
export const random = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

/** Any change of a frozen graph is an error. */
export const frozen = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
};
