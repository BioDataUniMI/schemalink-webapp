import yaml from 'js-yaml';
import { CommandKind, Graph, Node, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { toClassName } from '@neo4j-arrows/linkml';
import { ONTOLOGIES, SCHEMAS, attribute, frozen, hospital, inheritance, largeSchema, link, node, ontology, random } from '../testing/realisticSchemas';
import { menuTarget } from './menuActions';
import { Finding, inherits, inspectSchema } from './schemaChecks';
import { entityKey, monitorFindings, schemaStatus, summarizeSchema, withCertainFixes } from './schemaMonitor';
import { planSteps, stepActions } from './schemaPlan';
import { SCHEMA_NAME, allKeys, changeKey, diffGraphs, previewChanges, toggleChange } from './schemaPreview';
import { InvalidProposal, converter, proposeChanges } from './schemaProposal';

const inspect = (g: Graph) => inspectSchema(g, { kind: 'schema' }, ONTOLOGIES).findings;
const errors = (g: Graph) => inspect(g).filter(({ severity }) => severity === 'Error');
const problems = (g: Graph) => inspect(g).filter(({ severity }) => severity !== 'Note');
const convert = (g: Graph) => converter({ graph: g, diagramName: 'Test', ontologies: ONTOLOGIES, separation: 100 });
const change = (g: Graph, id: string, more: object): Graph => ({
  ...g, nodes: g.nodes.map((item) => (item.id === id ? { ...item, ...more } : item)),
  relationships: g.relationships.map((item) => (item.id === id ? { ...item, ...more } : item)),
});
const without = (g: Graph, id: string): Graph => ({
  ...g, nodes: g.nodes.filter((item) => item.id !== id), relationships: g.relationships.filter((r) => ![r.id, r.fromId, r.toId].includes(id)),
});
const add = (g: Graph, nodes: Node[], relationships: Relationship[] = []): Graph =>
  ({ ...g, nodes: [...g.nodes, ...nodes], relationships: [...g.relationships, ...relationships] });
/** Links between classes that exist, and one id for each entry. */
const expectSound = ({ nodes, relationships }: Graph) => {
  const ids = nodes.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(relationships.map(({ id }) => id)).size).toBe(relationships.length);
  relationships.forEach(({ fromId, toId }) => expect(ids).toEqual(expect.arrayContaining([fromId, toId])));
};
const names = (g: Graph) => g.nodes.map(({ caption }) => toClassName(caption)).sort();

describe.each(SCHEMAS)('%s', (name, make) => {
  const g = frozen(make());

  it('has no errors, and every finding is about something that exists', () => {
    expect(errors(g)).toEqual([]);
    const ids = new Set([...g.nodes, ...g.relationships].map(({ id }) => id));
    inspect(g).forEach(({ entity, related = [] }) => [...(entity.kind === 'schema' ? [] : [entity.id]), ...related].forEach((id) => expect(ids).toContain(id)));
  });

  it('is the same after the conversion to LinkML and back', () => {
    const { original, baseline, read } = convert(g);
    const { after } = read(original);
    expect(names(after)).toEqual(names(g));
    expect(after.relationships.filter((r) => !inherits(r)).map(({ type }) => type).sort())
      .toEqual(g.relationships.filter((r) => !inherits(r)).map(({ type }) => type).sort());
    expect(after.relationships.filter(inherits)).toHaveLength(g.relationships.filter(inherits).length);
    const { changes, schemaChanges } = previewChanges(g, baseline, after);
    expect([changes, schemaChanges]).toEqual([[], []]);
    // Again and again
    const twice = convert(after);
    expect(diffGraphs(after, twice.read(twice.original).after).changes).toEqual([]);
    expectSound(after);
    // Where the classes are does not change
    after.nodes.forEach((item) => expect(item.position).toEqual(g.nodes.find(({ caption }) => toClassName(caption) === toClassName(item.caption))?.position));
  });

  it('is watched as a whole, whatever the model has already checked', () => {
    const { findings, pending } = monitorFindings(g, new Map(), [], new Set(), name);
    const { classes, relationships, schema_texts } = summarizeSchema(g, name);
    expect(classes).toHaveLength(g.nodes.length);
    expect(pending.size).toBe(classes.length + relationships.length + Object.keys(schema_texts).length);
    const statuses = schemaStatus(g, findings, pending, name);
    pending.forEach((key) => expect(statuses.has(key)).toBe(true));
    findings.filter(({ severity }) => severity === 'Warning').forEach(({ entity }) => expect(statuses.get(entityKey(entity))).toBe('improve'));
    // The limits of the API
    classes.forEach((entry) => {
      expect(entry.name.length).toBeLessThanOrEqual(200);
      expect(entry.description.length).toBeLessThanOrEqual(1000);
    });
  });

  it('has a plan that covers each problem once, with something to do in every step', () => {
    const findings = [...inspect(g), ...monitorFindings(g, new Map(), [], new Set(), name).findings];
    const steps = planSteps(g, findings, new Set());
    const keys = steps.flatMap((step) => step.keys);
    expect(new Set(keys).size).toBe(keys.length);
    steps.forEach((step) => {
      expect(step.title).not.toMatch(/undefined/);
      expect(step.findings.length).toBeLessThanOrEqual(8);
      const actions = stepActions(g, step);
      expect(actions.length).toBeGreaterThan(0);
      actions.forEach((action) => 'prompt' in action && expect(action.prompt).not.toMatch(/undefined|\[object/));
    });
    // What was decided is over
    expect(planSteps(g, findings, new Set(keys))).toEqual([]);
  });

  it('can always add or correct a description and the guidelines, never both on the same entry', () => {
    const entries: [Node[], Relationship[], [CommandKind, CommandKind][]][] = [
      ...g.nodes.filter(({ abstract }) => !abstract).map((item): typeof entries[number] => [[item], [], [
        [CommandKind.AnnotateClassDescription, CommandKind.FixClassDescription], [CommandKind.GenerateClassGuidelines, CommandKind.GenerateClassGuidelines]]]),
      ...g.relationships.filter((r) => !inherits(r)).map((item): typeof entries[number] => [[], [item], [
        [CommandKind.AnnotateRelationshipDescription, CommandKind.FixRelationshipDescription],
        [CommandKind.GenerateRelationshipGuidelines, CommandKind.GenerateRelationshipGuidelines]]]),
    ];
    entries.forEach(([nodes, relationships, kinds]) => kinds.forEach(([adds, fixes]) => {
      const available = [menuTarget(false, adds, g, nodes, relationships), menuTarget(true, fixes, g, nodes, relationships)].filter(({ unavailable }) => !unavailable);
      expect(available).toHaveLength(1);
    }));
    // On everything together, each entry is either to describe or to correct
    const [missing, present] = [menuTarget(false, CommandKind.AnnotateSubschemaDescription, g, g.nodes, g.relationships),
      menuTarget(true, CommandKind.FixClassesAndAssociationsDescription, g, g.nodes, g.relationships)];
    const count = (target: typeof missing) => (target.unavailable ? 0 : target.nodes.length + target.relationships.length);
    expect(count(missing) + count(present)).toBe(g.nodes.length + g.relationships.filter((r) => !inherits(r)).length);
  });

  it('stays sound whichever part of a large change the user accepts', () => {
    const next = random(7);
    const some = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
    const [gone, renamed, target] = [some(g.nodes), some(g.nodes), some(g.nodes)];
    let after = add(without(g, gone.id), [node('new', 'Laboratory Test', { properties: { value: attribute('float') } })],
      [link('new1', 'new', 'requested for', target.id === gone.id ? 'new' : target.id)]);
    after = change(after, renamed.id, { caption: `${renamed.caption} Record`, description: 'Another one.' });
    const { baseline, read } = convert(g);
    const result = read(convert(after).original).after;
    const preview = previewChanges(g, baseline, result);
    expect(preview.changes.length).toBeGreaterThan(1);
    const everything = allKeys(preview);
    expect(names(preview.merge(everything))).toEqual(names(result));
    // Refusing everything leaves only what the conversion does to the names
    expect(diffGraphs(baseline, preview.merge(new Set())).changes).toEqual([]);
    for (let round = 0; round < 40; round++) {
      let selected = everything;
      for (let step = 0; step < 1 + round % 5; step++) selected = toggleChange(selected, Math.floor(next() * preview.changes.length), preview.requires);
      preview.changes.forEach((_, index) => selected.has(changeKey(index))
        && preview.requires[index].forEach((other) => expect(selected.has(changeKey(other))).toBe(true)));
      const merged = preview.merge(selected);
      expectSound(merged);
      expect(new Set(names(merged)).size).toBe(merged.nodes.length);
    }
  });
});

describe('Mistakes in a complex schema', () => {
  const cardinality = (low: unknown, high: unknown) => ({ source_minimum_cardinality: low, source_maximum_cardinality: high });
  // What is wrong, how it got wrong, the message, and how many entries it is about
  const MISTAKES: [string, (g: Graph) => Graph, RegExp, number][] = [
    ['two classes with names that differ only in case and spaces', (g) => add(g, [node('m1', 'healthcare  professional')], [link('m2', 'm1', 'works in', 'n8')]), /Multiple classes are named/, 2],
    ['a class without a name', (g) => change(g, 'n8', { caption: '   ' }), /Give this class a name/, 1],
    ['a class named only with symbols', (g) => change(g, 'n8', { caption: '—!?' }), /Give this class a name/, 1],
    ['a relationship without a name', (g) => change(g, 'n36', { type: ' ' }), /descriptive name/, 1],
    ['the same relationship twice, written in two ways', (g) => add(g, [], [link('m1', 'n2', 'Admitted_To', 'n8')]), /Duplicate relationship/, 2],
    ['a class that inherits from its own grandchild', (g) => add(g, [], [inheritance('m1', 'n1', 'n4')]), /Circular inheritance/, 3],
    ['a class that inherits from itself', (g) => add(g, [], [inheritance('m1', 'n8', 'n8')]), /Circular inheritance/, 1],
    ['an exclusive inheritance left alone', (g) => without(g, 'n25'), /Exclusive inheritance requires/, 1],
    ['a relationship to a class that is gone', (g) => change(g, 'n36', { toId: 'gone' }), /Missing endpoint/, 1],
    ['a minimum over the maximum', (g) => change(g, 'n30', cardinality(5, 2)), /Invalid source cardinality \(5\.\.2\)/, 1],
    ['a negative minimum', (g) => change(g, 'n30', cardinality(-1, 'N')), /Invalid source cardinality/, 1],
    ['a cardinality that is not whole', (g) => change(g, 'n30', cardinality(0, 1.5)), /Invalid source cardinality/, 1],
    ['a maximum that is not a number', (g) => change(g, 'n30', cardinality(0, NaN)), /Invalid source cardinality/, 1],
    ['two identifiers', (g) => change(g, 'n9', { properties: { id: attribute('string', { requiredType: RequiredType.IDENTIFIER }), icd10: attribute('string', { requiredType: RequiredType.IDENTIFIER }) } }), /Multiple identifiers/, 1],
    ['attributes with the same exported name', (g) => change(g, 'n2', { properties: { 'Admission Date': attribute(), admission_date: attribute(), admissionDate: attribute() }, constraints: [] }), /Several attributes export as "admission_date"/, 1],
    ['an attribute without a name', (g) => change(g, 'n2', { properties: { '': attribute() }, constraints: [] }), /Give each attribute a name/, 1],
    ['a constraint on an attribute that is gone', (g) => change(g, 'n2', { properties: {} }), /references missing attribute "age"/, 1],
    ['an ontology that is not available', (g) => change(g, 'n8', { ontologies: [ontology('unknown')] }), /not among the available ones/, 1],
    ['an attribute repeated from a distant ancestor', (g) => change(g, 'n4', { properties: { full_name: attribute('string', { requiredType: RequiredType.REQUIRED }) } }), /repeats attributes/, 1],
    ['an ontology repeated from a distant ancestor', (g) => change(g, 'n4', { ontologies: [ontology('ncit')] }), /same ontology annotation as its ancestor/, 1],
  ];

  it.each(MISTAKES)('finds %s, and corrects it without a model if it can', (_, breaks, message, count) => {
    const before = frozen(breaks(hospital()));
    const isIt = (finding: Finding) => message.test(finding.message);
    const already = inspect(hospital()).filter(isIt).length;
    const found = inspect(before).filter(isIt).slice(already ? -count : 0);
    expect(inspect(before).filter(isIt)).toHaveLength(already + count);
    found.flatMap(({ fixes, entity }) => fixes.map((fix) => ({ fix, entity }))).forEach(({ fix }) => {
      const after = fix.apply(before);
      expect(inspect(after).filter(isIt).length).toBeLessThan(already + count);
      // A correction creates no other error, and doing it again changes nothing
      const known = new Set(errors(before).map(({ message: text }) => text));
      expect(errors(after).filter(({ message: text }) => !known.has(text) && !message.test(text))).toEqual([]);
      expect(fix.apply(after)).toEqual(after);
    });
  });

  it('accepts what is unusual but correct', () => {
    const g = add(hospital(), [node('m1', 'Outpatient'), node('m2', 'Student', { properties: { full_name: attribute('integer') } }), node('m3', 'Medical Resident')], [
      // More parents that meet again above
      inheritance('m4', 'm3', 'n4'), inheritance('m5', 'm3', 'm2'), inheritance('m6', 'm2', 'n1'), inheritance('m7', 'm1', 'n2'),
      // The opposite direction, and another relationship between the same classes
      link('m8', 'n8', 'admitted to', 'n2'), link('m9', 'n2', 'dismissed from', 'n8'),
      link('m10', 'm1', 'visits', 'n8', { source_minimum_cardinality: 0, source_maximum_cardinality: 0 }),
    ]);
    expect(problems(g).map(({ subject, message }) => `${subject} ${message}`)).toEqual(problems(hospital()).map(({ subject, message }) => `${subject} ${message}`));
  });

  it('ends even if every certain correction is applied, one after the other', () => {
    let g = MISTAKES.filter(([title]) => !/without a name|only with symbols|inherits from (its|itself)/.test(title))
      .reduce((current, [, breaks]) => breaks(current), hospital());
    expect(errors(g).length).toBeGreaterThan(5);
    let rounds = 0;
    for (let next = errors(g).find(({ fixes }) => fixes.length); next; next = errors(g).find(({ fixes }) => fixes.length)) {
      g = next.fixes[0].apply(g);
      expect(++rounds).toBeLessThan(60);
    }
    expect(errors(g)).toEqual([]);
    expectSound(g);
  });

  it('is quick on schemas much larger than the usual ones', () => {
    const g = frozen(largeSchema(300));
    const started = Date.now();
    expect(errors(g)).toEqual([]);
    const { classes } = summarizeSchema(g, 'Company');
    expect(classes).toHaveLength(300);
    const steps = planSteps(g, monitorFindings(g, new Map(), [], new Set(), 'Company').findings, new Set());
    expect(steps.length).toBeGreaterThan(30);
    const { original, baseline, read } = convert(g);
    expect(previewChanges(g, baseline, read(original).after).changes).toEqual([]);
    expect(Date.now() - started).toBeLessThan(8000);
  });
});

describe('Answers of the model about a complex schema', () => {
  const g = frozen(hospital());
  let requested: { full_schema: string };
  const answer = (reply: (schema: any) => unknown) => {
    vi.stubGlobal('fetch', async (_: string, { body }: RequestInit) => {
      requested = JSON.parse(String(body));
      const result = reply(yaml.load(requested.full_schema));
      return { ok: true, text: async () => (typeof result === 'string' ? result : yaml.dump(result)) };
    });
    return proposeChanges('Do it.', { kind: CommandKind.OpenGPTDialog, graph: g, diagramName: 'Epidemic', ontologies: ONTOLOGIES, separation: 100, nodes: [], relationships: [] }, { quiet: true });
  };
  const edit = (change_: (classes: any, schema: any) => void) => answer((schema) => { change_(schema.classes, schema); return schema; });
  const summary = (proposal: Awaited<ReturnType<typeof answer>>) => proposal.changes.map(({ status, title }) => `${status} ${title}`);

  it('changes nothing if the answer is the same schema, whatever the order', async () => {
    expect(await answer((schema) => schema)).toMatchObject({ changed: false, changes: [], schemaChanges: [] });
    const reversed = await answer((schema) => ({ ...schema, classes: Object.fromEntries(Object.entries(schema.classes).reverse()) }));
    expect(reversed).toMatchObject({ changed: false, changes: [] });
  });

  it.each([
    ['nothing', ''], ['only text', 'I am sorry, I cannot do it.'], ['a list', '- Patient\n- Ward'], ['classes in a list', 'classes:\n  - Patient'],
    ['classes without content', 'classes:'], ['no class', 'classes: {}'], ['half an answer', 'classes:\n  Patient:\n    attributes: {name: {range: "str'],
  ])('refuses %s', async (_, reply) => {
    await expect(answer(() => reply)).rejects.toBeInstanceOf(InvalidProposal);
  });

  it('keeps what LinkML cannot express', async () => {
    const { after, changes } = await edit((classes) => { classes.Ward.description = 'A part of a hospital: beds, staff & "rooms" #1'; });
    expect(changes).toHaveLength(1);
    expect(after.nodes.find(({ caption }) => caption === 'Ward')?.description).toBe('A part of a hospital: beds, staff & "rooms" #1');
    const person = after.nodes.find(({ caption }) => caption === 'Person');
    expect(person?.properties.languages).toMatchObject({ collectionType: 'set', unique: true });
    expect(after.relationships.filter(({ relationshipType }) => relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE)).toHaveLength(2);
    expect(after.nodes.find(({ caption }) => caption === 'Patient')?.constraints).toHaveLength(1);
    expect(after).toMatchObject({ license: g.license, nerGuidelines: g.nerGuidelines });
  });

  it('follows a class that is renamed everywhere it is used', async () => {
    const proposal = await answer((schema) => yaml.load(yaml.dump(schema).replace(/\bPatient\b/g, 'SickPerson')));
    expect(summary(proposal).filter((title) => /^(added|removed)/.test(title))).toEqual([]);
    const { after } = proposal;
    expect(after.nodes.find(({ caption }) => caption === 'Treatment')?.properties.given_to.range).toBe('SickPerson');
    expectSound(after);
    // Refusing the new name also restores the types that use it
    const merged = proposal.merge(new Set());
    expect(merged.nodes.find(({ caption }) => caption === 'Treatment')?.properties.given_to.range).toBe('Patient');
  });

  it('leaves out relationships to classes that the answer does not define', async () => {
    const { after } = await edit((classes) => { delete classes.Ward; });
    expect(after.nodes.some(({ caption }) => caption === 'Ward')).toBe(false);
    expectSound(after);
  });

  it('tells apart a name that changes from the rest', async () => {
    const proposal = await edit((_, schema) => { schema.title = 2024; });
    expect(proposal).toMatchObject({ changed: true, changes: [], schemaChanges: [], renamed: { before: 'Epidemic', after: '2024' } });
    expect(allKeys({ ...proposal, diagramName: proposal.renamed })).toEqual(new Set([SCHEMA_NAME]));
    expect((await edit((_, schema) => { schema.title = 'Epidemic'; })).renamed).toBeUndefined();
    expect((await edit((_, schema) => { schema.title = null; })).renamed).toBeUndefined();
  });

  it('tells which ontologies are not available, and adds the others', async () => {
    const proposal = await edit((classes) => { classes.Ward.annotations = { annotators: 'sqlite:obo:obi, sqlite:obo:madeup' }; });
    expect(proposal.unavailable).toEqual(['madeup']);
    expect(proposal.after.nodes.find(({ caption }) => caption === 'Ward')?.ontologies?.map(({ id }) => id)).toEqual(['obi']);
  });

  it('puts a new superclass above its subclasses, without covering another class', async () => {
    const { after } = await edit((classes) => {
      classes.Facility = { is_a: 'NamedEntity', description: 'A place.', attributes: { floor: { range: 'integer' } } };
      classes.Ward.is_a = 'Facility';
      delete classes.Ward.attributes;
    });
    const [facility, ward] = ['Facility', 'Ward'].map((name) => after.nodes.find(({ caption }) => caption === name) as Node);
    expect(facility.position.y).toBeLessThan(ward.position.y);
    expect(after.relationships.some((r) => inherits(r) && r.fromId === ward.id && r.toId === facility.id)).toBe(true);
    expect(facility.properties.floor.range).toBe('integer');
  });
});

describe('Corrections that need no model', () => {
  it.each(SCHEMAS)('keep %s sound, and are the only ones that the plan offers', (_, make) => {
    const g = frozen(make());
    const { classes, relationships } = summarizeSchema(g);
    const about = (kind: 'class' | 'relationship', id: string, issue: string, related: string[] = []): Finding =>
      ({ severity: 'Warning', issue, subject: id, message: 'Because.', entity: { kind, id }, related, fixes: [], forModel: true, monitorKey: id });
    const findings = [
      ...relationships.map(({ id }) => about('relationship', id, 'wrong_direction')),
      ...classes.slice(1).map(({ id }, index) => about('class', id, 'same_meaning', [classes[index].id])),
    ].map(withCertainFixes(g)).filter(({ fixes }) => fixes.length);
    expect(findings.length).toBeGreaterThan(0);
    findings.forEach((finding) => {
      const actions = stepActions(g, { title: '', keys: [], findings: [finding] });
      expect(actions.every((action) => 'fix' in action)).toBe(true);
      finding.fixes.forEach(({ apply }) => {
        const after = apply(g);
        expectSound(after);
        expect(errors(after)).toEqual([]);
        expect(apply(after)).toEqual(after);
      });
    });
  });
});
