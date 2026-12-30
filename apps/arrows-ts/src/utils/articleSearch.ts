import { buildPubmedQuery } from './pubmedKeywords';

export type ArticleSource = 'pubmed' | 'crossref' | 'arxiv';

export interface Article {
  // PMID, DOI or arXiv identifier
  id: string;
  // Only for PubMed: other places must not read a DOI as a PMID
  pmid?: string;
  title: string;
  abstract: string;
  authors: string;
  year: string;
  journal: string;
}

export interface ArticleResults {
  articles: Article[];
  // True when no article has all the keywords and these have at least one
  partial: boolean;
}

export const ARTICLE_SOURCES: {
  key: ArticleSource;
  name: string;
  idName: string;
  about: string;
}[] = [
  { key: 'pubmed', name: 'PubMed', idName: 'PMID', about: 'Biomedicine and life sciences' },
  { key: 'crossref', name: 'Crossref', idName: 'DOI', about: 'Articles of every discipline' },
  { key: 'arxiv', name: 'arXiv', idName: 'arXiv', about: 'Preprints in computer science, physics, mathematics and more' },
];

const MAX_RESULTS = 5;
const CROSSREF_ROWS = 40;
// Shorter Crossref abstracts are mostly editorial notices or cut texts
const MIN_ABSTRACT = 200;

const request = async (url: string, options?: RequestInit) => {
  const response = await fetch(url, options);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : `the service returned ${response.status}`
    );
  }
  return response;
};

const listAuthors = (names: string[]) =>
  names.slice(0, 3).join(', ') + (names.length > 3 ? ' et al.' : '');

const searchPubmed = async (keywords: string[]): Promise<ArticleResults> => {
  const eutils = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
  const findIds = async (term: string): Promise<string[]> => {
    const response = await request(
      `${eutils}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(term)}&retmax=${MAX_RESULTS}&sort=relevance&retmode=json`
    );
    return (await response.json())?.esearchresult?.idlist || [];
  };
  const all = buildPubmedQuery(keywords, 'AND');
  const any = buildPubmedQuery(keywords, 'OR');
  let ids = await findIds(all);
  let partial = false;
  if (ids.length === 0 && any !== all) {
    ids = await findIds(any);
    partial = ids.length > 0;
  }
  if (ids.length === 0) return { articles: [], partial: false };
  const xml = await request(
    `${eutils}/efetch.fcgi?db=pubmed&id=${ids.join(',')}&rettype=abstract&retmode=xml`
  ).then((r) => r.text());
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const articles = Array.from(doc.querySelectorAll('PubmedArticle'))
    .map((article) => {
      const text = (selector: string) =>
        article.querySelector(selector)?.textContent || '';
      const pmid = text('PMID');
      return {
        id: pmid,
        pmid,
        title: text('ArticleTitle'),
        abstract: Array.from(article.querySelectorAll('AbstractText'))
          .map((a) => a.textContent)
          .join(' '),
        authors: listAuthors(
          Array.from(article.querySelectorAll('Author')).map((a) =>
            [
              a.querySelector('LastName')?.textContent,
              a.querySelector('Initials')?.textContent,
            ]
              .filter(Boolean)
              .join(' ')
          )
        ),
        year: text('PubDate Year') || text('PubDate MedlineDate').slice(0, 4),
        journal: text('ISOAbbreviation') || text('Title'),
      };
    })
    .filter((a) => a.abstract);
  return { articles, partial };
};

/** Plain text of a Crossref title or abstract, which can hold JATS or HTML tags. */
export const plainText = (markup: unknown): string => {
  const parse = (html: string) =>
    new DOMParser().parseFromString(html, 'text/html').body;
  const body = parse(
    String(markup ?? '')
      // Section headings, such as "Abstract" or "Methods", are not part of the text
      .replace(/<jats:title\b[^>]*>[\s\S]*?<\/jats:title>/gi, ' ')
      .replace(/<\/?(jats:)?(p|sec|list|list-item|br)\b[^>]*>/gi, ' ')
  );
  let text = body.textContent || '';
  // Some publishers escape the entities twice
  if (/&(amp|lt|gt|quot|#\d+|#x[\da-f]+);/i.test(text)) {
    text = parse(text.replace(/</g, '&lt;')).textContent || '';
  }
  return text.replace(/\s+/g, ' ').trim();
};

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Whether every word of the keyword is in the text, as such or as the start of a word. */
const mentions = (textWords: string[], keyword: string) =>
  words(keyword).every((word) => {
    const stem = word.length > 4 ? word.replace(/s$/, '') : word;
    return textWords.some((w) =>
      stem.length > 4 ? w.startsWith(stem) : w === stem
    );
  });

/**
 * Crossref takes one request per second from each network. The browser cannot
 * read its refusal and only reports that the request failed, so it tries again.
 */
const requestCrossref = async (url: string): Promise<Response> => {
  for (const pause of [0, 1500, 3000]) {
    await new Promise((resolve) => setTimeout(resolve, pause));
    const response = await fetch(url).catch(() => null);
    if (response?.ok) return response;
    if (response && response.status !== 429) {
      throw new Error(`the service returned ${response.status}`);
    }
  }
  throw new Error('the service is busy, try again in a few seconds.');
};

const searchCrossref = async (keywords: string[]): Promise<ArticleResults> => {
  const terms = keywords.map((k) => k.trim()).filter(Boolean);
  const params = new URLSearchParams({
    'query.bibliographic': terms.join(' '),
    // Not posted-content: with the preprints it also holds blog posts
    filter: 'has-abstract:true,type:journal-article,type:proceedings-article',
    rows: String(CROSSREF_ROWS),
    select: 'DOI,title,abstract,author,issued,container-title',
  });
  const data = await requestCrossref(
    `https://api.crossref.org/works?${params}`
  ).then((r) => r.json());
  const titles = new Set<string>();
  const found = ((data?.message?.items || []) as any[])
    .map((item) => {
      const title = plainText(item.title?.[0]);
      const abstract = plainText(item.abstract);
      const textWords = words(`${title} ${abstract}`);
      return {
        matches: terms.filter((term) => mentions(textWords, term)).length,
        article: {
          id: String(item.DOI || ''),
          title,
          abstract,
          authors: listAuthors(
            ((item.author || []) as any[])
              .map((a) => a.family || a.name || '')
              .filter(Boolean)
          ),
          year: String(item.issued?.['date-parts']?.[0]?.[0] || ''),
          journal: plainText(item['container-title']?.[0]),
        },
      };
    })
    .filter(({ matches, article: { id, title, abstract } }) => {
      // The same work often has several DOIs (preprint, article, versions)
      const key = title.toLowerCase();
      if (!matches || !id || !title || titles.has(key)) return false;
      if (abstract.length < MIN_ABSTRACT) return false;
      titles.add(key);
      return true;
    });
  // Crossref cannot require every keyword, so it is checked here
  const complete = found.filter(({ matches }) => matches === terms.length);
  const partial = complete.length === 0 && found.length > 0;
  return {
    articles: (partial
      ? [...found].sort((a, b) => b.matches - a.matches)
      : complete
    )
      .slice(0, MAX_RESULTS)
      .map(({ article }) => article),
    partial,
  };
};

const searchArxiv = async (keywords: string[]): Promise<ArticleResults> => {
  const response = await request(import.meta.env.VITE_ARXIV_SEARCH_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      keywords: keywords.map((k) => k.trim().slice(0, 200)).filter(Boolean),
    }),
  });
  const { articles, partial } = await response.json();
  return { articles, partial };
};

/** Articles with an abstract that mention the keywords. */
export const searchArticles = (
  source: ArticleSource,
  keywords: string[]
): Promise<ArticleResults> =>
  ({ pubmed: searchPubmed, crossref: searchCrossref, arxiv: searchArxiv }[
    source
  ](keywords));
