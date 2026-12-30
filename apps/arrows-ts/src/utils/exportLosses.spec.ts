import { SpiresType, fromGraph, toYaml } from '@neo4j-arrows/linkml';
import { Graph, Navigation, RelationshipType } from '@neo4j-arrows/model';
import { SCHEMAS, attribute, frozen, inheritance, link, node, ontology } from '../testing/realisticSchemas';
import { PG_SCHEMA, SchemaFormat, exportLosses } from './exportLosses';

const { LINKML, LINKML_PG, LINKML_OO, RE, ER } = SpiresType;

/** A schema that every format holds, except SPIRES (ER), which has no relationships. */
const plain = () => ({
  style: {}, graphTypeMode: 'Strict',
  nodes: [node('a', 'Person', { description: '', properties: { p: attribute() } }), node('b', 'Patient', { description: '' }), node('c', 'Doctor', { description: '' }), node('d', 'Ward', { description: '' })],
  relationships: [inheritance('i1', 'b', 'a'), inheritance('i2', 'c', 'a'), link('r', 'b', 'admitted to', 'd', { description: '' }), link('s', 'c', 'visits', 'b', { description: '', properties: { q: attribute() } })],
});
type Plain = any;
const entries: Record<string, (g: Plain) => any> = { class: (g) => g.nodes[0], relationship: (g) => g.relationships[3] };
const on = (kind: string, more: object) => (g: Plain) => { Object.assign(entries[kind](g), more); };
const attributeOf = (kind: string, more: object) => (g: Plain) => { Object.assign(Object.values(entries[kind](g).properties)[0] as object, more); };
const inherit = (more: object) => (g: Plain) => { Object.assign(g.relationships[0], more); };

// What is added to the schema, the feature, and the formats other than SPIRES (ER) that leave it out.
// Those of PG-Schema and LinkML OO are what the API writes.
const LINKMLS = [LINKML, LINKML_PG, LINKML_OO, RE];
const CASES: [string, (g: Plain) => void, string, SchemaFormat[]][] = [
  ['schema description', (g) => { g.description = 'People.'; }, 'Schema description', [PG_SCHEMA]],
  ['license', (g) => { g.license = 'MIT'; }, 'License', [PG_SCHEMA]],
  ['schema guidelines', (g) => { g.reGuidelines = 'Only facts.'; }, 'Schema guidelines', [PG_SCHEMA, LINKML_OO]],
  ['loose type', (g) => { g.graphTypeMode = 'Loose'; }, 'Loose schema type', LINKMLS],
  ...['class', 'relationship'].flatMap((kind): typeof CASES => [
    [`${kind} description`, on(kind, { description: 'What it is.' }), 'Descriptions', [PG_SCHEMA]],
    [`${kind} examples`, on(kind, { examples: ['Ada'] }), 'Examples', [PG_SCHEMA, LINKML_OO]],
    [`${kind} ontologies`, on(kind, { ontologies: [ontology('ncit')] }), 'Ontologies', [PG_SCHEMA]],
    [`${kind} guidelines`, on(kind, { ieGuidelines: 'Ignore pronouns.' }), 'IE guidelines', [PG_SCHEMA, LINKML_OO]],
    [`${kind} pattern`, on(kind, { pattern: { rules: [{ operator: 'ends_with', value: 'itis' }] } }), 'Patterns', [PG_SCHEMA, LINKML_OO]],
  ]),
  ['abstract', on('class', { abstract: true }), 'Abstract classes', [LINKML_OO]],
  ['open class', on('class', { open: { class: true } }), 'Open classes', LINKMLS],
  ['open attributes', on('class', { open: { properties: true } }), 'Open attributes', LINKMLS],
  ['disjoint', on('class', { constraints: [{ type: 'disjoint', node: 'Ward' }] }), 'Disjoint classes', LINKMLS],
  ['value constraint', on('class', { constraints: [{ on: 'p', type: 'property_value', operator: '>', value: 7 }] }), 'Value constraints', LINKMLS],
  ['equality with another attribute', on('class', { constraints: [{ on: 'p', type: 'equal', target: 'Ward.p' }] }), 'Value constraints', LINKMLS],
  ['comparison with another attribute', on('class', { constraints: [{ on: 'p', type: 'less_than', target: 'Ward.p' }] }), 'Value constraints', [PG_SCHEMA, ...LINKMLS]],
  ['attribute description', attributeOf('class', { description: 'What it is.' }), 'Attribute descriptions', [PG_SCHEMA]],
  ...['class', 'relationship'].map((kind): typeof CASES[number] =>
    [`${kind} attribute with a URI`, attributeOf(kind, { range: 'uriorcurie' }), 'URIORCURIE type (exported as STRING)', [PG_SCHEMA]]),
  ['list', attributeOf('class', { collectionType: 'list' }), 'Lists, sets and arrays', [PG_SCHEMA, LINKML_OO]],
  ['set', attributeOf('class', { collectionType: 'set' }), 'Lists, sets and arrays', [PG_SCHEMA, LINKML_OO]],
  ['array', attributeOf('class', { collectionType: 'array', dimensions: 3 }), 'Lists, sets and arrays', [PG_SCHEMA, LINKML_OO]],
  ['array without dimensions', attributeOf('class', { collectionType: 'array' }), 'Lists, sets and arrays', [PG_SCHEMA, ...LINKMLS]],
  ['array without dimensions in a relationship', attributeOf('relationship', { collectionType: 'array' }), 'Lists, sets and arrays', [PG_SCHEMA, LINKML, RE]],
  ['required', attributeOf('class', { requiredType: 'required' }), 'Required attributes', [LINKML_OO]],
  ['identifier', attributeOf('class', { requiredType: 'identifier' }), 'Identifiers', [LINKML_OO]],
  ['identifier of a relationship', attributeOf('relationship', { requiredType: 'identifier' }), 'Identifiers', [PG_SCHEMA]],
  ['unique', attributeOf('class', { unique: true }), 'Unique attributes', LINKMLS],
  ['source cardinality', on('relationship', { source_minimum_cardinality: 1, source_maximum_cardinality: 1 }), 'Source cardinalities', [PG_SCHEMA, LINKML_OO]],
  ['target cardinality', on('relationship', { target_minimum_cardinality: 1, target_maximum_cardinality: 1 }), 'Target cardinalities other than 0, 1 and N', []],
  ['larger target cardinality', on('relationship', { target_minimum_cardinality: 2, target_maximum_cardinality: 5 }), 'Target cardinalities other than 0, 1 and N', [PG_SCHEMA]],
  ['navigation', on('relationship', { navigation: Navigation.Directional }), 'Navigation', [PG_SCHEMA, LINKML, LINKML_PG, RE]],
  ['optional inheritance', inherit({ required: false }), 'Optional inheritance', LINKMLS],
  ['exclusive inheritance', inherit({ relationshipType: RelationshipType.EXCLUSIVE_INHERITANCE }), 'Exclusive inheritance', [PG_SCHEMA, ...LINKMLS]],
  ['more superclasses', (g) => { g.relationships.push(inheritance('i3', 'b', 'd')); }, 'Superclasses after the first one', [LINKML_OO]],
];

const features = (g: Graph, format: SchemaFormat) => exportLosses(g, format).map(({ feature }) => feature);
const text = (g: Graph, format: SpiresType) => toYaml(fromGraph('Test', g, format));

describe('what an export leaves out', () => {
  it('is nothing for a plain schema', () => {
    [PG_SCHEMA, LINKML, LINKML_PG, RE].forEach((format) => expect(features(plain() as Plain, format as SchemaFormat)).toEqual([]));
    expect(features(plain() as Plain, LINKML_OO)).toEqual(['Relationship attributes']);
    expect(features(plain() as Plain, ER)).toEqual(['Relationships']);
  });

  it.each(CASES)('%s', (_, change, feature, formats) => {
    const g = plain() as Plain;
    change(g);
    frozen(g);
    [PG_SCHEMA, ...LINKMLS].forEach((format) => expect([format, features(g, format as SchemaFormat).includes(feature)]).toEqual([format, formats.includes(format as SchemaFormat)]));
    // The text of the export is the same with and without it, when it is left out
    const isDropped = feature !== 'Exclusive inheritance';  // Its link disappears
    [LINKML, LINKML_PG, RE].forEach((format) => expect([format, text(g, format) === text(plain() as Plain, format)]).toEqual([format, isDropped && formats.includes(format)]));
  });

  it('tells where, without internal names', () => {
    const losses = exportLosses(SCHEMAS[0][1](), PG_SCHEMA);
    const where = (feature: string) => losses.find((loss) => loss.feature === feature)?.where;
    expect(where('Lists, sets and arrays')).toEqual(['Person: nicknames', 'Person: languages']);
    expect(where('Exclusive inheritance')).toEqual(['Physician is a Healthcare Professional', 'Nurse is a Healthcare Professional']);
    expect(where('License')).toEqual([]);
  });

  it.each(SCHEMAS)('has readable entries for %s', (_, make) => {
    const g = frozen(make());
    [PG_SCHEMA, ...Object.values(SpiresType)].forEach((format) => exportLosses(g, format as SchemaFormat).forEach(({ where }) => {
      expect(new Set(where).size).toBe(where.length);
      where.forEach((entry) => expect(entry).not.toMatch(/undefined|unnamed/));
    }));
  });
});
