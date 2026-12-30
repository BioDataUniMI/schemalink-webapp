import { afterEach, describe, expect, it, vi } from 'vitest';
import { plainText, searchArticles } from './articleSearch';

const answer = (...bodies: unknown[]) => {
  const fetch = vi.fn();
  bodies.forEach((body) =>
    fetch.mockResolvedValueOnce(
      new Response(typeof body === 'string' ? body : JSON.stringify(body))
    )
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const work = (DOI: string, title: string, abstract: string) => ({
  DOI,
  title: [title],
  abstract,
  author: [{ family: 'Rossi' }, { name: 'WHO' }],
  issued: { 'date-parts': [[2024, 5]] },
  'container-title': ['Policy &amp; Data'],
});
const long = ' More.'.repeat(40);
const crossref = (...items: unknown[]) => ({ message: { items } });

describe('article search', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cleans the markup of Crossref abstracts', () => {
    expect(
      plainText(
        '<jats:title>Abstract</jats:title><jats:p>CO<jats:sub>2</jats:sub> &amp;amp; p &amp;lt; 0.05.</jats:p><jats:p>End</jats:p>'
      )
    ).toBe('CO2 & p < 0.05. End');
    expect(plainText(undefined)).toBe('');
  });

  it('keeps the Crossref articles with all the keywords', async () => {
    const fetch = answer(
      crossref(
        work('10.1/a', 'Only policies', `Nothing else.${long}`),
        work('10.1/b', 'Climate policies', `<jats:p>A knowledge graph.${long}</jats:p>`),
        work('10.1/c', 'climate policies', `A knowledge graph, second version.${long}`),
        work('10.1/d', 'Notice', 'Knowledge graph policies')
      )
    );
    expect(
      await searchArticles('crossref', ['knowledge graphs', ' policies ', ''])
    ).toEqual({
      partial: false,
      articles: [
        {
          id: '10.1/b',
          title: 'Climate policies',
          abstract: `A knowledge graph.${long}`,
          authors: 'Rossi, WHO',
          year: '2024',
          journal: 'Policy & Data',
        },
      ],
    });
    expect(fetch.mock.calls[0][0]).toContain('has-abstract%3Atrue');
  });

  it('shows Crossref articles with some keywords, best first', async () => {
    answer(
      crossref(
        work('10.1/a', 'Carbon', long),
        work('10.1/b', 'Carbon tax', long),
        work('10.1/c', 'Unrelated', long)
      )
    );
    const { articles, partial } = await searchArticles('crossref', [
      'carbon',
      'tax',
      'Italy',
    ]);
    expect(partial).toBe(true);
    expect(articles.map((a) => a.id)).toEqual(['10.1/b', '10.1/a']);
  });

  it('tries Crossref again when it refuses the request', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetch);
    const failed = expect(searchArticles('crossref', ['a'])).rejects.toThrow(
      'the service is busy'
    );
    await vi.runAllTimersAsync();
    await failed;
    expect(fetch).toHaveBeenCalledTimes(3);

    fetch
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(crossref())));
    const found = searchArticles('crossref', ['a']);
    await vi.runAllTimersAsync();
    expect((await found).articles).toEqual([]);
    vi.useRealTimers();
  });

  it('does not match short words inside others', async () => {
    answer(crossref(work('10.1/a', 'Training', `Main terrain.${long}`)));
    expect((await searchArticles('crossref', ['AI'])).articles).toEqual([]);
  });

  it('reads PubMed and falls back to any keyword', async () => {
    const fetch = answer(
      { esearchresult: { idlist: [] } },
      { esearchresult: { idlist: ['7', '8'] } },
      `<S><PubmedArticle><PMID>7</PMID><ArticleTitle>T</ArticleTitle><AbstractText>One.</AbstractText><AbstractText>Two.</AbstractText>
       <Author><LastName>Bo</LastName><Initials>C</Initials></Author><PubDate><MedlineDate>2020 Jan</MedlineDate></PubDate><ISOAbbreviation>J</ISOAbbreviation></PubmedArticle>
       <PubmedArticle><PMID>8</PMID><ArticleTitle>No abstract</ArticleTitle></PubmedArticle></S>`
    );
    expect(await searchArticles('pubmed', ['a', 'b'])).toEqual({
      partial: true,
      articles: [
        { id: '7', pmid: '7', title: 'T', abstract: 'One. Two.', authors: 'Bo C', year: '2020', journal: 'J' },
      ],
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('reports the error of the service', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('{"error":"arXiv did not answer"}', { status: 502 })
      )
    );
    await expect(searchArticles('arxiv', ['a'])).rejects.toThrow(
      'arXiv did not answer'
    );
  });
});
