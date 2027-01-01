import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  describeRunning,
  extractionSteps,
  statusIn,
  stepsOf,
} from './extractionProgress';

const nodes = [
  { id: 'n0', caption: 'Gene' },
  { id: 'n1', caption: 'Gene product' },
  { id: 'n2', caption: 'Disease' },
  { id: 'n3', caption: 'miRNA' },
  { id: 'n4', caption: '' },
];
const relationships = [
  { id: 'r0', type: 'contributes to', fromId: 'n0', toId: 'n2' },
  { id: 'r1', type: 'contributes to', fromId: 'n3', toId: 'n2' },
  { id: 'r2', type: 'is a', fromId: 'n1', toId: 'n0', relationshipType: 'INHERITANCE' },
];
const steps = extractionSteps(nodes, relationships);
const run = (...events: [string, string][]) =>
  events.reduce((all, [event, name]) => applyEvent(all, event, name), steps);
const statuses = (all: typeof steps) =>
  Object.fromEntries(all.map(({ id, status }) => [id, status]));

describe('extraction progress', () => {
  it('follows classes and relationships, not inheritance', () => {
    expect(steps.map(({ id }) => id)).toEqual(['n0', 'n1', 'n2', 'n3', 'r0', 'r1']);
  });

  it('shows several classes in progress together', () => {
    const now = run(['NE_START', 'Gene'], ['NE_START', 'MiRna'], ['NE_START', 'Disease'], ['NE_DONE', 'Gene']);
    expect(statuses(now)).toEqual({
      n0: 'done', n1: 'pending', n2: 'extracting', n3: 'extracting', r0: 'pending', r1: 'pending',
    });
    expect(describeRunning(now)).toBe('Extracting Disease, miRNA…');
  });

  it('tells apart relationships with the same type', () => {
    const now = run(['RE_START', 'MiRnaContributesToDiseaseRelationship']);
    expect(statuses(now)).toMatchObject({ r0: 'pending', r1: 'extracting' });
    expect(describeRunning(now)).toBe('Extracting relation contributes to…');
  });

  it('falls back to similar names, of the same kind only', () => {
    expect(stepsOf(steps, 'Diseases', 'entity').map(({ id }) => id)).toEqual(['n2']);
    expect(stepsOf(steps, 'Diseases', 'relation')).toEqual([]);
    expect(run(['NE_START', 'Protein'], ['NE_GROUNDED', 'Gene'])).toBe(steps);
  });

  it('keeps a class and a relationship with the same id apart', () => {
    const same = extractionSteps(nodes, [{ ...relationships[0], id: 'n0' }]);
    const now = applyEvent(same, 'NE_START', 'Gene');
    expect(statusIn(now, 'n0', 'entity')).toBe('extracting');
    expect(statusIn(now, 'n0', 'relation')).toBe('pending');
  });

  it('ends a class when all its requests end', () => {
    const open: [string, string][] = [['NE_START', 'Gene'], ['NE_START', 'Gene'], ['NE_DONE', 'Gene']];
    expect(statuses(run(...open)).n0).toBe('extracting');
    expect(statuses(run(...open, ['NE_DONE', 'Gene'])).n0).toBe('done');
  });

  it('shortens long lists', () => {
    const now = run(['NE_START', 'Gene'], ['NE_START', 'GeneProduct'], ['NE_START', 'Disease'], ['NE_START', 'MiRna']);
    expect(describeRunning(now)).toBe('Extracting Gene, Gene product, Disease and 1 more…');
    expect(describeRunning(steps)).toBeNull();
  });
});
