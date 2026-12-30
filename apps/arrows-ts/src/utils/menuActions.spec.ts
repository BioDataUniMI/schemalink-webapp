import { CommandKind, Graph, Node, Relationship, RelationshipType } from '@neo4j-arrows/model';
import { menuTarget } from './menuActions';

const text = (description = '') => ({ description, range: 'string', requiredType: 'optional' });
const node = (caption: string, more: object = {}) => ({ id: caption, caption, entityType: 'node', description: '', properties: {}, ...more }) as unknown as Node;
const link = (type: string, more: object = {}) => ({
  id: type, type, entityType: 'relationship', description: '', properties: {}, relationshipType: RelationshipType.ASSOCIATION, ...more,
}) as unknown as Relationship;
const graph = (more: object = {}) => ({ nodes: [], relationships: [], style: {}, description: '', ...more }) as unknown as Graph;

const why = (fixes: boolean, kind: CommandKind, nodes: Node[], relationships: Relationship[] = [], g = graph()) =>
  menuTarget(fixes, kind, g, nodes, relationships).unavailable;

describe('What the menu can do on the selection', () => {
  it('corrects only what exists, and writes a text only where there is none', () => {
    const [empty, full] = [node('A'), node('B', { description: 'A letter.', ieGuidelines: 'Only capitals.', examples: ['b'], ontologies: [{ id: 'go' }] })];
    for (const [add, fix] of [
      [CommandKind.AnnotateClassDescription, CommandKind.FixClassDescription],
      [CommandKind.GenerateClassGuidelines, CommandKind.GenerateClassGuidelines],
    ]) {
      expect([why(false, add, [empty]), why(true, fix, [full])]).toEqual([undefined, undefined]);
      expect(why(false, add, [full])).toMatch(/already there: use Fix/);
      expect(why(true, fix, [empty])).toMatch(/to correct: add (it|them) first/);
    }
    // More examples and ontologies are welcome
    for (const [add, fix] of [
      [CommandKind.AnnotateClassExample, CommandKind.FixClassExample], [CommandKind.AnnotateClassOntology, CommandKind.FixClassOntology],
    ]) {
      expect([why(false, add, [empty]), why(false, add, [full]), why(true, fix, [full])]).toEqual([undefined, undefined, undefined]);
      expect(why(true, fix, [empty])).toMatch(/^There are no .* to correct/);
    }
    expect(why(true, CommandKind.FixClassName, [empty])).toBeUndefined();
    expect(why(true, CommandKind.FixRelationshipCardinality, [], [link('owns')])).toBeUndefined();
  });

  it('leaves out of a selection what the operation is not for', () => {
    const nodes = [node('A'), node('B', { description: 'A letter.' }), node('C', { abstract: true })];
    const links = [link('owns'), link('likes', { description: 'To like.' }), link('', { relationshipType: RelationshipType.INHERITANCE })];
    const names = (fixes: boolean, kind: CommandKind) => {
      const target = menuTarget(fixes, kind, graph(), nodes, links);
      return [target.nodes.map(({ caption }) => caption), target.relationships.map(({ type }) => type)];
    };
    expect(names(false, CommandKind.AnnotateSubschemaDescription)).toEqual([['A', 'C'], ['owns']]);
    expect(names(true, CommandKind.FixClassesAndAssociationsDescription)).toEqual([['B'], ['likes']]);
    expect(names(false, CommandKind.GenerateSubschemaGuidelines)).toEqual([['A', 'B'], ['owns', 'likes']]);
    expect(names(false, CommandKind.MergeEquivalentClasses)[0]).toHaveLength(3);
    expect(why(false, CommandKind.AnnotateRelationshipDescription, [], [links[2]])).toBe('What you selected cannot have a description.');
  });

  it('looks at the attributes', () => {
    const [none, some, all] = [{}, { a: text('A.'), b: text() }, { a: text('A.') }].map((properties) => node('A', { properties }));
    expect(why(false, CommandKind.AddAttributesDescription, [none])).toMatch(/no attributes/);
    expect(why(false, CommandKind.AddAttributesDescription, [some])).toBeUndefined();
    expect(why(false, CommandKind.AddAttributesDescription, [all])).toMatch(/use Fix/);
    expect(why(true, CommandKind.FixClassAttributesDescription, [some])).toBeUndefined();
    expect(why(true, CommandKind.FixClassAttributesDescription, [node('A', { properties: { a: text() } })])).toMatch(/no descriptions of attributes/);
    expect(why(true, CommandKind.FixClassAttributesName, [none])).toMatch(/no attributes/);
    const [described, bare] = [text('A.'), text()].map((a) => [link('owns', { properties: { a } })]);
    expect(why(false, CommandKind.AddRelationshipAttributesDescription, [], described)).toMatch(/use Fix/);
    expect(why(true, CommandKind.FixRelationshipAttributesDescription, [], described)).toBeUndefined();
    expect(why(false, CommandKind.AddRelationshipAttributesDescription, [], bare)).toBeUndefined();
    expect(why(true, CommandKind.FixRelationshipAttributesDescription, [], bare)).toMatch(/no descriptions of attributes/);
  });

  it('does the same for the texts of the schema', () => {
    const [description, guidelines] = [CommandKind.AnnotateSchemaDescription, CommandKind.GenerateSchemaGuidelines];
    const named = (fixes: boolean, name: string) => menuTarget(fixes, CommandKind.SuggestSchemaName, graph(), [], [], name).unavailable;
    expect([named(false, 'Untitled schema'), named(true, 'Books')]).toEqual([undefined, undefined]);
    expect([named(false, 'Books'), named(true, 'Untitled schema (2)')]).toEqual([expect.stringMatching(/use Fix/), expect.stringMatching(/add it first/)]);
    const partial = graph({ description: 'Letters.', nerGuidelines: 'Only capitals.' });
    expect([why(false, description, []), why(true, description, [], [], partial), why(false, guidelines, [], [], partial), why(true, guidelines, [], [], partial)])
      .toEqual([undefined, undefined, undefined, undefined]);
    expect(why(true, description, [])).toBe('There is no description to correct: add it first.');
    expect(why(false, description, [], [], partial)).toBe('The description is already there: use Fix to change it.');
    expect(why(false, guidelines, [], [], graph({ nerGuidelines: 'A.', reGuidelines: 'B.' }))).toMatch(/already there/);
    expect(why(true, guidelines, [])).toMatch(/^There are no/);
  });
});
