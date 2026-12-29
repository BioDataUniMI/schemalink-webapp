import { describe, expect, it } from 'vitest';
import { buildPubmedQuery, summarizeSchema } from './pubmedKeywords';

describe('PubMed keywords', () => {
  it('summarizes named entities and typed relations', () => {
    const graph = {
      nodes: [
        { id: 'n1', caption: 'miRNA', description: 'Small RNA' },
        { id: 'n2', caption: 'Disease' },
        { id: 'n3', caption: '' },
      ],
      relationships: [
        { fromId: 'n1', toId: 'n2', type: 'over expressed in' },
        { fromId: 'n1', toId: 'n2', type: undefined },
        { fromId: 'n1', toId: 'n3', type: 'targets' },
      ],
    } as any;
    expect(summarizeSchema(graph, 'RNA')).toEqual({
      title: 'RNA',
      entities: [
        { name: 'miRNA', description: 'Small RNA' },
        { name: 'Disease', description: '' },
      ],
      relations: [
        { subject: 'miRNA', predicate: 'over expressed in', object: 'Disease' },
      ],
    });
  });

  it('ignores blank keywords', () => {
    expect(buildPubmedQuery([' microRNA ', '', 'breast cancer'], 'AND')).toBe(
      '(microRNA) AND (breast cancer)'
    );
    expect(buildPubmedQuery(['', ' ', ''], 'OR')).toBe('');
  });
});
