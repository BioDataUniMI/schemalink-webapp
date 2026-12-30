import { beforeEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { SpiresType, fromGraph, toYaml } from '@neo4j-arrows/linkml';
import { CommandKind, Graph, Node, Point, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { Finding } from './schemaChecks';
import { removeRelationship, reverseRelationship } from './schemaFixes';
import { Action, Checked, checkSchema, judge, judgeAll, tryFix } from './tryFix';

const attribute = { description: '', range: 'string', requiredType: RequiredType.OPTIONAL };
const node = (id: string, caption: string, names: string[] = []): Node => ({
  id, caption, entityType: 'node', position: new Point(0, 0), style: {}, description: `About ${caption}.`, ontologies: [],
  properties: Object.fromEntries(names.map((name) => [name, attribute])),
});
const link = (id: string, fromId: string, toId: string, type = ''): Relationship => ({
  id, fromId, toId, type, entityType: 'relationship', properties: {}, style: {}, description: 'Something.',
  relationshipType: type ? RelationshipType.ASSOCIATION : RelationshipType.INHERITANCE,
});
// As on the canvas, a class and a relationship have the same id
const graph = (): Graph => ({
  style: {}, description: 'Vehicles.',
  nodes: [node('n0', 'Vehicle', ['speed']), node('n1', 'Truck', ['load']), node('n2', 'Person', ['name'])],
  relationships: [link('n0', 'n2', 'n1', 'drives'), link('n1', 'n2', 'n0', 'owns')],
});
const missing: Finding = {
  severity: 'Warning', issue: 'missing_parent', subject: 'Truck', message: 'Every Truck is also a Vehicle.', entity: { kind: 'class', id: 'n1' },
  related: ['n0'], fixes: [], monitorKey: 'k', operations: [{ kind: CommandKind.FixInconsistencies, label: 'Fix' }],
};
const fixWithAi: Action = { label: 'Fix', kind: CommandKind.FixInconsistencies, prompt: 'Correct it.', nodes: [], relationships: [] };
const withParent = () => {
  const g = graph();
  g.relationships.push(link('n2', 'n1', 'n0'));
  return g;
};

describe('Verdict on a correction', () => {
  const reasons = (after: Graph, finding = missing, later: Finding[] = []) => judge(graph(), after, finding, [], later).reasons.join(' ');

  it('accepts what solves the problem and keeps the rest', () => {
    expect(reasons(withParent())).toBe('');
    expect(reasons(graph())).toContain('Truck does not inherit from Vehicle yet');
  });

  it('refuses to lose classes, relationships and attributes that are not part of the problem', () => {
    const [noPerson, noLink, noAttribute, inherited] = [withParent(), withParent(), withParent(), withParent()];
    noPerson.nodes.pop();
    noPerson.relationships = noPerson.relationships.slice(2);
    expect(reasons(noPerson)).toBe('It removed the class Person.');
    noLink.relationships.shift();
    expect(reasons(noLink)).toBe('It removed the relationship Person → drives → Truck.');
    noAttribute.nodes[1] = node('n1', 'Truck');
    expect(reasons(noAttribute)).toBe('It removed the attribute load of Truck.');
    // Truck still has it, from Vehicle
    inherited.nodes = [node('n0', 'Vehicle', ['speed', 'load']), node('n1', 'Truck'), inherited.nodes[2]];
    expect(reasons(inherited)).toBe('');
  });

  it('lets one of two equal classes go, with its relationships', () => {
    const same: Finding = { ...missing, issue: 'same_meaning' };
    const merged = graph();
    merged.nodes.splice(1, 1);
    merged.nodes[0] = node('n0', 'Vehicle', ['speed', 'load']);
    merged.relationships = [link('a', 'n2', 'n0', 'drives'), link('b', 'n2', 'n0', 'owns')];
    expect(reasons(merged, same)).toBe('');
    expect(reasons(graph(), same)).toContain('still two classes');
  });

  it('refuses new problems, but a new class can be completed later', () => {
    const after = withParent();
    after.nodes.push(node('n9', 'Driver'));
    const about = (id: string, more: Partial<Finding> = {}): Finding => ({ severity: 'Warning', subject: id, message: 'Bad.', entity: { kind: 'class', id }, fixes: [], ...more });
    const incomplete = { message: 'Could be more complete.', byField: [{ message: 'No ontologies.' }] };
    expect(reasons(after, missing, [about('n9', incomplete), about('n0', { severity: 'Note' })])).toBe('');
    expect(reasons(after, missing, [about('n9')])).toBe('It created new problems. n9: Bad.');
    expect(reasons(after, missing, [about('n0', incomplete)])).toBe('It created new problems. n0: No ontologies.');
    // It was there before, although the class has now another id
    after.nodes[0] = { ...after.nodes[0], id: 'x' };
    after.relationships = after.relationships.map((r) => (r.toId === 'n0' ? { ...r, toId: 'x' } : r));
    expect(judge(graph(), after, missing, [about('n0', incomplete)], [about('x', incomplete)]).reasons).toEqual([]);
  });
});

describe('Verdict on a correction that touches more than the problem', () => {
  const about = (id: string, issue: string | undefined, more: Partial<Finding> = {}): Finding =>
    ({ severity: 'Warning', subject: id, message: `${issue}.`, issue, monitorKey: issue, entity: { kind: 'class', id }, fixes: [], ...more });

  it('lets go only the attribute that the problem is about', () => {
    const hidden = about('n1', 'hidden_relationship', { related: ['n2'], values: ['load'] });
    const good = graph();
    good.nodes[1] = node('n1', 'Truck');
    expect(judge(graph(), good, hidden, [], []).reasons).toEqual([]);
    // Person is involved too, but its name has nothing to do with it
    const greedy = { ...good, nodes: [good.nodes[0], good.nodes[1], node('n2', 'Person')] };
    expect(judge(graph(), greedy, hidden, [], []).reasons).toEqual(['It removed the attribute name of Person.']);
    const unlinked = { ...good, relationships: [good.relationships[1]] };
    expect(judge(graph(), unlinked, hidden, [], []).reasons[0]).toContain('No relationship connects Truck and Person');
  });

  it('leaves for later what does not depend on the correction', () => {
    const result = judge(graph(), withParent(), missing, [], [
      about('n1', 'unclear_name'), about('n1', 'wrong_parent'), about('n1', undefined, { monitorKey: undefined, field: 'ontologies', message: 'Same ontology.' }),
    ]);
    expect(result).toEqual({ reasons: [], followUps: ['n1: unclear_name.', 'n1: wrong_parent.', 'n1: Same ontology.'] });
    expect(judge(graph(), withParent(), missing, [], [about('n1', 'misplaced_attribute')]).reasons).toEqual(['It created new problems. n1: misplaced_attribute.']);
    // An instance is not a kind of its class
    expect(judge(graph(), withParent(), missing, [], [about('n1', 'single_instance')]).reasons).toHaveLength(1);
    const renamed = withParent();
    renamed.nodes[1] = { ...renamed.nodes[1], caption: 'Lorry' };
    expect(judge(graph(), renamed, missing, [], [about('n1', 'unclear_name')]).reasons).toHaveLength(1);
  });
});

describe('Verdict on more problems at once', () => {
  it('tells which ones are left, and what no problem explains', () => {
    const other: Finding = { ...missing, subject: 'Person', entity: { kind: 'class', id: 'n2' } };
    const after = withParent();
    expect(judgeAll(graph(), after, [missing, other], [], []).reasons).toEqual(['The problem is still there. Person does not inherit from Vehicle yet.']);
    after.relationships.shift();
    expect(judgeAll(graph(), after, [missing, other], [], []).reasons).toContain('It removed the relationship Person → drives → Truck.');
  });
});

describe('Try and check', () => {
  const answers: (string | number)[] = [];
  const requests: { path: string; body: any }[] = [];
  let problems: (body: any) => object[] = () => [];
  const controller = () => new AbortController();
  const options = (signal = controller().signal) =>
    ({ username: 'ann', diagramName: 'test', ontologies: [], separation: 100, ignored: new Set<string>(), signal });
  /** The answer of the model, which rewrites the schema that it receives. */
  const answer = (change: (classes: any) => void = () => undefined) => {
    const schema: any = yaml.load(toYaml(fromGraph('test', graph(), SpiresType.LINKML)));
    change(schema.classes);
    return yaml.dump(schema);
  };
  const solution = answer((classes) => { classes.Truck.is_a = 'Vehicle'; });

  beforeEach(() => {
    answers.length = 0;
    requests.length = 0;
    problems = () => [];
    vi.stubGlobal('fetch', async (url: string, { body, signal }: RequestInit) => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const path = url.includes('monitor') ? 'monitor' : 'generate';
      requests.push({ path, body: JSON.parse(String(body)) });
      if (path === 'monitor') return { ok: true, json: async () => ({ problems: problems(JSON.parse(String(body))) }) };
      const next = answers.shift();
      return typeof next === 'number'
        ? { ok: false, status: next, json: async () => ({ error: 'The model is not available.' }) }
        : { ok: true, text: async () => next };
    });
  });
  const start = async (): Promise<Checked> => {
    const checked = await checkSchema(graph(), { verdicts: new Map(), compared: new Set(), concerns: [] }, options());
    requests.length = 0;
    return checked;
  };
  const sent = (path: string) => requests.filter((request) => request.path === path).map(({ body }) => body);

  it('accepts a good answer, after checking only what changed', async () => {
    answers.push(solution);
    const result = await tryFix(graph(), [missing], fixWithAi, await start(), options());
    expect(result).toMatchObject({ attempts: 1, doubts: [], reasons: [] });
    expect(sent('generate')[0].operation).toBe('FixInconsistencies');
    const truck = sent('monitor').map(({ classes, class_targets, relationship_targets }) =>
      [classes.filter(({ id }: any) => class_targets.includes(id)).map(({ name }: any) => name), relationship_targets]);
    expect(truck).toEqual([[['Truck'], []], [['Truck'], []]]);
  });

  it('tries again once, telling what was wrong', async () => {
    answers.push(answer((classes) => { classes.Truck.is_a = 'Vehicle'; delete classes.Person; }), solution);
    const result = await tryFix(graph(), [missing], fixWithAi, await start(), options());
    expect(result).toMatchObject({ attempts: 2, doubts: [], reasons: [expect.stringContaining('the class Person')] });
    expect(sent('generate')[1].prompt).toContain('It removed the class Person');
  });

  it('leaves the decision to the user after two attempts, and tells the doubts', async () => {
    problems = ({ meaning, class_targets }) => (meaning ? [] : class_targets.map((id: string) =>
      ({ kind: 'class', id, status: 'red', issue: 'wrong_description', reason: 'No.', operation: 'FixClassDescription' })));
    const checked = await start();
    problems = ({ meaning, classes }) => (meaning ? classes.filter(({ name }: any) => name === 'Truck').map(({ id }: any) =>
      ({ kind: 'class', id, status: 'yellow', issue: 'misplaced_attribute', reason: 'No.', operation: 'FixInconsistencies' })) : []);
    answers.push(solution, solution);
    const result = await tryFix(graph(), [missing], fixWithAi, checked, options());
    expect(result.proposal?.changes).toHaveLength(1);
    expect(result).toMatchObject({ attempts: 2, doubts: [expect.stringContaining('new problems')], reasons: [expect.stringContaining('new problems'), expect.stringContaining('new problems')] });
  });

  it('shows each answer before checking it, and stops trying once the user is waiting', async () => {
    const wrong = answer((classes) => { classes.Truck.is_a = 'Vehicle'; delete classes.Person; });
    const checked = await start();
    const shown: (number | undefined)[] = [];
    answers.push(wrong, solution);
    await tryFix(graph(), [missing], fixWithAi, checked, { ...options(), onProposal: (proposal) => shown.push(proposal?.changes.length) });
    expect(shown).toEqual([undefined, 4, undefined, 1]);

    answers.push(wrong);
    let attempts = 2;
    const result = await tryFix(graph(), [missing], fixWithAi, checked, { ...options(), attempts: () => attempts, onProposal: (proposal) => { if (proposal) attempts = 1; } });
    expect(result).toMatchObject({ attempts: 1, doubts: [expect.stringContaining('the class Person')] });
  });

  it('keeps the doubts about the answer that the user sees for the next request', async () => {
    const checked = await start();
    // The second answer is worse: the first one is proposed
    answers.push(answer((classes) => { classes.Truck.is_a = 'Vehicle'; delete classes.Person; }), answer((classes) => { delete classes.Person; }));
    const { doubts, discarded } = await tryFix(graph(), [missing], fixWithAi, checked, options());
    expect(doubts).toEqual([expect.stringContaining('the class Person')]);
    expect(discarded).toHaveLength(2);
    expect(discarded![1]).toContain(doubts.join(' '));
    expect(discarded![0]).toContain('does not inherit from Vehicle yet');

    answers.push(solution);
    await tryFix(graph(), [missing], { ...fixWithAi, discarded } as Action, checked, options());
    const { prompt } = sent('generate').pop()!;
    expect(prompt.indexOf(discarded![1])).toBeGreaterThan(prompt.indexOf(discarded![0]));
  });

  it('tells the model which ontologies are not available', async () => {
    const checked = await start();
    answers.push(answer((classes) => { classes.Truck.annotations = { annotators: 'sqlite:obo:ctao' }; }), solution);
    const { reasons } = await tryFix(graph(), [missing], fixWithAi, checked, options());
    expect(reasons).toEqual([expect.stringContaining('ontologies that are not available: ctao')]);
    expect(sent('generate')[1].prompt).toContain('not available: ctao');
  });

  it('does not accept an empty, invalid or missing answer', async () => {
    const checked = await start();
    answers.push(answer(), 'classes: 3');
    expect(await tryFix(graph(), [missing], fixWithAi, checked, options()))
      .toMatchObject({ attempts: 2, reasons: ['The answer did not change the schema.', 'The answer was not a valid schema.'] });
    answers.push(502, 502);
    expect(await tryFix(graph(), [missing], fixWithAi, checked, options()))
      .toMatchObject({ attempts: 2, reasons: ['The model is not available.', 'The model is not available.'] });
  });

  it('removes what is wrong without asking the model', async () => {
    const g = graph();
    g.relationships.push(link('n2', 'n2', 'n1', 'is the driver of'));
    const repeated: Finding = {
      severity: 'Warning', issue: 'repeated_relationship', subject: 'owns', message: 'Repeated.', entity: { kind: 'relationship', id: 'n2' }, related: ['n0'],
      monitorKey: 'r', fixes: [removeRelationship(g.relationships[2], 'Delete relationship')], operations: missing.operations,
    };
    const result = await tryFix(g, [repeated], { label: 'Delete', fix: repeated.fixes[0] }, await checkSchema(g, { verdicts: new Map(), compared: new Set(), concerns: [] }, options()), options());
    expect(result.doubts).toEqual([]);
    expect(result.proposal?.after.relationships.map(({ type }) => type)).toEqual(['drives', 'owns']);
    expect(sent('generate')).toEqual([]);
  });

  it('does not take the problems that a reversed relationship already had for new ones', async () => {
    const g = graph();
    g.relationships[0].ontologies = [{ id: 'ro', name: 'RO', description: '', namespace: '', annotator: 'sqlite:obo:ro' }];
    const missingTerm = (id: string): Finding => ({ severity: 'Warning', field: 'ontologies', subject: 'drives', message: 'Not there.', entity: { kind: 'relationship', id }, fixes: [] });
    const wrong: Finding = { severity: 'Error', issue: 'wrong_direction', subject: 'drives', message: 'Reversed.', entity: { kind: 'relationship', id: 'n0' }, fixes: [], monitorKey: 'd' };
    const fix = reverseRelationship(g, g.relationships[0]);
    const result = await tryFix(g, [wrong], { label: fix.label, fix }, await checkSchema(g, { verdicts: new Map(), compared: new Set(), concerns: [] }, options()), options());
    expect(result.doubts).toEqual([]);
    expect(result.proposal?.after.relationships[0]).toMatchObject({ id: 'n0', fromId: 'n1', toId: 'n2' });
    const ids = new Map([['relationship|n0', 'relationship|n0']]);
    expect(judge(g, fix.apply(g), wrong, [missingTerm('n0')], [missingTerm('n0')], ids).reasons.join()).not.toContain('created');
    expect(judge(g, fix.apply(g), wrong, [missingTerm('n0')], [{ ...missingTerm('n0'), message: 'Another.' }], ids).reasons.join()).toContain('Another.');
  });

  it('stops when the user asks for it', async () => {
    const checked = await start();
    const stop = controller();
    stop.abort();
    await expect(tryFix(graph(), [missing], fixWithAi, checked, options(stop.signal))).rejects.toThrow('Stopped.');
    expect(requests).toEqual([]);
  });
});
