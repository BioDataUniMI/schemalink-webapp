import { beforeEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { CommandKind, Graph, Node, Point, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { contentOf, customAction, improveStep, keepPlaces, planKey, planSteps, prepareStep, proposeStep, retryAction, stepActions, unrelatedChanges } from './schemaPlan';
import { Finding, inspectSchema } from './schemaChecks';
import { previewChanges } from './schemaPreview';
import { monitorFindings } from './schemaMonitor';

const attribute = { description: '', range: 'string', requiredType: RequiredType.OPTIONAL };
const ontology = { id: 'go', name: 'GO', description: '', namespace: '', annotator: '' };
const node = (id: string, caption: string, names: string[] = [], more: Partial<Node> = {}): Node => ({
  id, caption, entityType: 'node', position: new Point(0, 0), style: {}, description: `About ${caption}.`, ontologies: [ontology], examples: [],
  properties: Object.fromEntries(names.map((name) => [name, attribute])), ...more,
});
const link = (id: string, fromId: string, toId: string, type: string): Relationship => ({
  id, fromId, toId, type, entityType: 'relationship', properties: {}, style: {}, description: 'Something.', relationshipType: RelationshipType.ASSOCIATION,
});
const graph = (): Graph => ({
  style: {}, description: 'Vehicles.', nerGuidelines: 'Only named ones.', reGuidelines: 'Only stated ones.',
  nodes: [node('n0', 'Vehicle', ['speed']), node('n1', 'Truck', ['load', 'speed'], { examples: ['Scania', 'banana'], ontologies: [{ ...ontology, id: 'so' }] }), node('n2', 'Person', ['name'])],
  relationships: [link('n0', 'n2', 'n1', 'drives'), link('n1', 'n2', 'n0', 'owns')],
});
const known = { verdicts: new Map(), compared: new Set<string>(), concerns: [] };
const options = () => ({ username: 'ann', diagramName: 'test', ontologies: [ontology, { ...ontology, id: 'so' }], separation: 100, ignored: new Set<string>(), signal: new AbortController().signal });
let requests: any[];
let onGenerate: (classes: any) => void;

beforeEach(() => {
  requests = [];
  onGenerate = (classes) => { classes.Truck.is_a = 'Vehicle'; };
  vi.stubGlobal('fetch', async (url: string, { body }: RequestInit) => {
    const request = JSON.parse(String(body));
    if (url.includes('monitor')) {
      const { meaning, classes, class_targets } = request;
      const truck = classes.find(({ name }: any) => name === 'Truck');
      const problem = (issue: string, related: string[], more = {}) =>
        ({ kind: 'class', id: truck.id, status: 'yellow', issue, reason: `${issue}.`, operation: 'FixInconsistencies', related, ...more });
      return { ok: true, json: async () => ({ problems: meaning && class_targets.includes(truck.id) ? [
        ...(truck.examples.includes('banana') ? [problem('wrong_example', [], { values: ['banana'] })] : []),
        ...(truck.parents.length ? [] : [problem('only_a_value', [])]),
      ] : [] }) };
    }
    requests.push(request);
    const schema: any = yaml.load(request.full_schema);
    onGenerate(schema.classes);
    return { ok: true, text: async () => yaml.dump(schema) };
  });
});

const next = (g: Graph, decided = new Set<string>()) => prepareStep(g, known, decided, options(), vi.fn());

describe('Steps of a plan', () => {
  const all = (g: Graph) => [...inspectSchema(g, { kind: 'schema' }).findings, ...monitorFindings(g, new Map()).findings];

  it('covers every error and warning, with the same operation for more entries in one step', () => {
    const g = graph();
    g.nerGuidelines = g.reGuidelines = '';
    g.nodes.push(node('n3', 'City', ['name'], { ontologies: [], description: '' }), node('n4', 'Garage', ['name'], { ontologies: [] }));
    g.relationships[0].source_minimum_cardinality = -1;
    const findings = all(g);
    const steps = planSteps(g, findings, new Set());
    expect(steps.map(({ title }) => title)).toEqual([
      expect.stringContaining('Invalid source cardinality'), 'Isolated class: City', 'Isolated class: Garage', 'Add a description: City',
      'Add ontologies: City, Garage', 'Write the guidelines: Schema · NER guidelines, Schema · RE guidelines',
    ]);
    const parts = findings.filter(({ severity }) => severity !== 'Note').flatMap((finding) => finding.byField ?? [finding]);
    expect(steps.flatMap((step) => step.findings)).toHaveLength(parts.length);
    const [action] = stepActions(g, steps[4]);
    expect(action).toMatchObject({ kind: CommandKind.AnnotateSubschemaOntology, nodes: [{ caption: 'City' }, { caption: 'Garage' }] });
    // The model or a certain change: the user can choose
    expect(stepActions(g, steps[1]).map(({ label }) => label)).toEqual(['Fix with AI', 'Delete class']);
    // What was decided does not come back
    expect(planSteps(g, findings, new Set(steps[4].keys))).toHaveLength(steps.length - 1);
  });

  it('recognizes a problem when the ids and the descriptions change', () => {
    const finding: Finding = { issue: 'missing_parent', severity: 'Warning', subject: 'Truck', message: 'A.', entity: { kind: 'class', id: 'n1' }, related: ['n0'], fixes: [] };
    const other = graph();
    other.nodes = other.nodes.map((item) => ({ ...item, id: `x${item.id}`, description: 'Other.' }));
    expect(planKey(other, { ...finding, message: 'B.', entity: { kind: 'class', id: 'xn1' }, related: ['xn0'] })).toBe(planKey(graph(), finding));
  });
});

describe('Going through a plan', () => {
  it('prepares one step at a time, each from the result of the previous one', async () => {
    const first = await next(graph());
    expect(first).toMatchObject({ step: { title: 'This could be an attribute: Truck' }, ahead: ['An example does not fit: Truck'], outcome: { doubts: [] } });
    // Truck now inherits the attribute that it also has
    const second = await next(first!.outcome!.proposal!.after, new Set(first!.step.keys));
    expect(second).toMatchObject({ step: { findings: [{ issue: 'repeated_attribute' }] }, chosen: { label: 'Remove speed' } });
    const third = await next(second!.outcome!.proposal!.after, new Set(second!.step.keys));
    expect(third).toMatchObject({ chosen: { label: 'Remove banana' }, ahead: [] });
    expect(await next(third!.outcome!.proposal!.after)).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('shows a proposal that the checks do not like, with their doubts', async () => {
    onGenerate = (classes) => { delete classes.Person; };
    const { outcome } = (await next(graph()))!;
    expect(outcome?.proposal?.changes.map(({ title }) => title)).toContain('Person');
    expect(outcome?.doubts.join(' ')).toMatch(/still there.*the class Person/);
  });

  it('proposes what the user asks for, and marks what goes beyond the problem', async () => {
    const step = (await next(graph()))!;
    onGenerate = (classes) => {
      classes.Truck.is_a = 'Vehicle';
      classes.Person.description = 'Somebody.';
    };
    const again = await proposeStep(step, customAction(step.graph, step.step, 'Also describe Person'), options());
    expect(requests[1]).toMatchObject({ operation: 'OpenGPTDialog', prompt: expect.stringContaining('Also describe Person') });
    const extra = unrelatedChanges(again);
    expect(again.outcome?.proposal?.changes.map(({ title }, index) => [title, extra.has(index)])).toEqual([['Person', true], ['Truck is a Vehicle', false]]);
  });

  it('shows a certain change before it is checked, and asks the model once if the user is waiting', async () => {
    const onUnchecked = vi.fn();
    const g = graph();
    g.relationships.push({ ...link('n2', 'n1', 'n0', ''), relationshipType: RelationshipType.INHERITANCE });
    const step = await prepareStep(g, known, new Set(), options(), vi.fn(), onUnchecked);
    expect(onUnchecked.mock.calls[0][0]).toMatchObject({ chosen: { label: 'Remove speed' }, outcome: { attempts: 1 } });
    expect(onUnchecked.mock.calls[0][0].outcome.checked).toBeUndefined();
    expect(step?.outcome?.proposal?.changes).toEqual(onUnchecked.mock.calls[0][0].outcome.proposal.changes);

    onGenerate = (classes) => { delete classes.Person; };
    const wrong = (await prepareStep(graph(), known, new Set(), { ...options(), attempts: () => 1 }, vi.fn()))!;
    expect(requests).toHaveLength(1);
    await proposeStep(wrong, retryAction(wrong), { ...options(), attempts: () => 1 });
    expect(requests[1].prompt).toContain('It removed the class Person');
    // The model also knows what it answered
    expect(requests[1].prompt).toContain('removed Person');
    expect(retryAction(wrong)).toMatchObject({ because: wrong.outcome!.doubts });

    onGenerate = () => undefined;
    const same = await improveStep(wrong, { ...options(), attempts: () => 1 });
    expect(same).toMatchObject({ unimproved: 'The answer did not change the schema.', outcome: { proposal: wrong.outcome!.proposal, doubts: wrong.outcome!.doubts } });
  });

  it('can give a name to the schema', async () => {
    const g = graph();
    const unnamed = { ...options(), diagramName: 'Untitled schema' };
    vi.stubGlobal('fetch', async (url: string, { body }: RequestInit) => {
      if (url.includes('monitor')) return { ok: true, json: async () => ({ problems: [] }) };
      const { full_schema, operation } = JSON.parse(String(body));
      requests.push(operation);
      return { ok: true, text: async () => yaml.dump({ ...(yaml.load(full_schema) as object), title: 'Vehicles and owners' }) };
    });
    const [step] = planSteps(g, monitorFindings(g, new Map(), [], new Set(), unnamed.diagramName).findings.filter(({ subject }) => subject.endsWith('Name')), new Set());
    const { outcome } = await proposeStep({ graph: g, step, actions: [], ahead: [], checked: { findings: step.findings, known } }, stepActions(g, step)[0], unnamed);
    expect(requests).toEqual(['SuggestSchemaName']);
    expect(outcome).toMatchObject({ doubts: [], proposal: { changed: true, renamed: { before: 'Untitled schema', after: 'Vehicles and owners' } } });
  });

  it('can turn a relationship around', async () => {
    const step = (await next(graph()))!;
    const g = graph();
    g.relationships[0] = link('n9', 'n1', 'n2', 'is driven by');
    const finding: Finding = { issue: 'wrong_direction', severity: 'Error', subject: '', message: '', entity: { kind: 'relationship', id: 'n0' }, fixes: [] };
    const proposal = { ...step.outcome!.proposal!, ...previewChanges(graph(), graph(), g), after: g };
    expect(proposal.changes.map(({ status }) => status)).toEqual(['added', 'removed']);
    expect(unrelatedChanges({ ...step, graph: graph(), step: { ...step.step, findings: [finding] }, outcome: { ...step.outcome!, proposal } }).size).toBe(0);
  });

  it('keeps the description that a model adds to a relationship without one', async () => {
    const g = graph();
    g.relationships[0].description = '';
    onGenerate = (classes) => {
      const triple: any = Object.values(classes).find(({ description }: any) => /^A triple/.test(description ?? ''));
      triple.description += '. A person drives a truck.';
    };
    const [step] = planSteps(g, monitorFindings(g, new Map()).findings, new Set());
    const { outcome } = await proposeStep({ graph: g, step, actions: [], ahead: [], checked: { findings: [], known } }, stepActions(g, step)[0], options());
    expect(outcome?.proposal?.changes.map(({ fields }) => fields)).toEqual([[{ label: 'Description', before: undefined, after: 'A person drives a truck.' }]]);
  });

  it('keeps where the user moved the classes', () => {
    const [before, after] = [graph(), graph()];
    before.nodes[1] = { ...before.nodes[1], position: new Point(50, 60) };
    expect(contentOf(before)).toBe(contentOf(after));
    after.nodes[1] = { ...after.nodes[1], id: 'other', description: 'New.' };
    expect(contentOf(before)).not.toBe(contentOf(after));
    expect(keepPlaces(before, after).nodes[1]).toMatchObject({ id: 'other', description: 'New.', position: { x: 50, y: 60 } });
  });
});
