import type { SchemaSummary } from '@neo4j-arrows/api';
import { fingerprint } from './fingerprint';

/** The last keywords suggested for a schema and a source, kept in this browser. */
const KEY = 'schemalink_article_keywords';
const KEPT = 50;

type Entry = [id: string, keywords: string[]];

const idOf = (summary: SchemaSummary, source: string) =>
  fingerprint(JSON.stringify([source, summary]));

const load = (): Entry[] => {
  try {
    const entries = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(entries)
      ? entries.filter(
          (entry) =>
            Array.isArray(entry) &&
            Array.isArray(entry[1]) &&
            entry[1].length === 3 &&
            entry[1].every((keyword: unknown) => typeof keyword === 'string')
        )
      : [];
  } catch {
    return [];
  }
};

export const cachedKeywords = (summary: SchemaSummary, source: string) =>
  load().find(([id]) => id === idOf(summary, source))?.[1];

export const cacheKeywords = (
  summary: SchemaSummary,
  source: string,
  keywords: string[]
) => {
  const id = idOf(summary, source);
  const others = load().filter(([other]) => other !== id);
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify([...others, [id, keywords]].slice(-KEPT))
    );
  } catch {
    // Storage full or unavailable: the model is asked again next time
  }
};
