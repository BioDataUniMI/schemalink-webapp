export interface Citation {
  /** When to cite it */
  use: string;
  title: string;
  authors: string;
  venue: string;
  url: string;
  /** Name of the downloaded file */
  file: string;
  bibtex: string;
}

export const CITATIONS: Citation[] = [
  {
    use: 'If SchemaLink and its intelligent editor are useful to you',
    title: 'SchemaLink: An Intelligent Web Editor for LinkML Schema Curation',
    authors: 'E. Cavalleri, P. Perlasca, J. H. Caufield, J. Reese, C. J. Mungall, M. Mesiti',
    venue: 'arXiv:2608.12529, 2026',
    url: 'https://arxiv.org/abs/2608.12529',
    file: 'schemalink-editor.bib',
    bibtex: `@misc{cavalleri2026schemalink,
  title         = {{SchemaLink}: An Intelligent Web Editor for {LinkML} Schema Curation},
  author        = {Cavalleri, Emanuele and Perlasca, Paolo and Caufield, J. Harry and Reese, Justin and Mungall, Christopher J. and Mesiti, Marco},
  year          = {2026},
  eprint        = {2608.12529},
  archivePrefix = {arXiv},
  primaryClass  = {cs.DB},
  url           = {https://arxiv.org/abs/2608.12529}
}
`,
  },
  {
    use: 'If the schema-driven information extraction engine is useful to you',
    title: 'Schema-Driven Structured Information Extraction from Biomedical Literature via Large Language Models',
    authors: 'E. Cavalleri, A. Rastegar Mojarad, J. H. Caufield, J. Reese, C. J. Mungall, M. Mesiti',
    venue: 'CIKM 2026, pp. 432–442',
    url: 'https://dl.acm.org/doi/abs/10.1145/3799682.3840835',
    file: 'schemalink-engine.bib',
    bibtex: `@inproceedings{cavalleri2026schemadriven,
  title     = {Schema-Driven Structured Information Extraction from Biomedical Literature via Large Language Models},
  author    = {Cavalleri, Emanuele and Rastegar Mojarad, Ali and Caufield, J. Harry and Reese, Justin and Mungall, Christopher J. and Mesiti, Marco},
  booktitle = {Proceedings of the 35th ACM International Conference on Information and Knowledge Management},
  year      = {2026},
  month     = nov,
  pages     = {432--442},
  publisher = {ACM},
  address   = {New York, NY, USA},
  doi       = {10.1145/3799682.3840835},
  url       = {https://doi.org/10.1145/3799682.3840835}
}
`,
  },
];
