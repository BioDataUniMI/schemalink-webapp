import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheKeywords, cachedKeywords } from './keywordCache';

const schema = (title: string) => ({
  title,
  entities: [{ name: 'Gene', description: '' }],
  relations: [],
});
const words = ['miR-21', 'breast cancer', 'gene expression'];
let saved: Record<string, string>;

describe('suggested keywords cache', () => {
  beforeEach(() => {
    saved = {};
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved[key] ?? null,
      setItem: (key: string, value: string) => void (saved[key] = value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('finds the last keywords of the same schema and source only', () => {
    cacheKeywords(schema('A'), 'pubmed', ['x', 'y', 'z']);
    cacheKeywords(schema('A'), 'pubmed', words);
    expect(cachedKeywords(schema('A'), 'pubmed')).toEqual(words);
    expect(cachedKeywords(schema('A'), 'arxiv')).toBeUndefined();
    expect(cachedKeywords(schema('B'), 'pubmed')).toBeUndefined();
  });

  it('keeps the 50 most recent ones', () => {
    for (let i = 0; i < 51; i++) cacheKeywords(schema(`S${i}`), 'pubmed', words);
    expect(cachedKeywords(schema('S0'), 'pubmed')).toBeUndefined();
    expect(cachedKeywords(schema('S1'), 'pubmed')).toEqual(words);
  });

  it('ignores damaged or unavailable storage', () => {
    for (const damaged of ['{', '{}', '[1, ["a"], ["a", [1, 2, 3]]]']) {
      saved['schemalink_article_keywords'] = damaged;
      expect(cachedKeywords(schema('A'), 'pubmed')).toBeUndefined();
    }
    vi.stubGlobal('localStorage', undefined);
    expect(() => cacheKeywords(schema('A'), 'pubmed', words)).not.toThrow();
    expect(cachedKeywords(schema('A'), 'pubmed')).toBeUndefined();
  });
});
