import React, { useState } from 'react';
import { Button } from 'semantic-ui-react';
import { CITATIONS, Citation } from '../data/citations';
import { downloadFile } from '../utils/downloadFile';

const CitationEntry = ({ use, title, authors, venue, url, file, bibtex }: Citation) => {
  const [copied, setCopied] = useState<boolean>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bibtex);
      setCopied(true);
    } catch {
      setCopied(false);  // The text can still be selected
    }
  };
  const download = () => {
    const address = URL.createObjectURL(new Blob([bibtex], { type: 'application/x-bibtex' }));
    downloadFile(address, file);
    URL.revokeObjectURL(address);
  };

  return (
    <div style={{ marginBottom: 18 }}>
      <p style={{ marginBottom: 4 }}>{use}, please cite:</p>
      <a href={url} target="_blank" rel="noreferrer" style={{ fontWeight: 700 }}>{title}</a>
      <div style={{ color: '#475569', fontSize: 13 }}>{authors}. {venue}.</div>
      <pre tabIndex={0} aria-label={`BibTeX of ${title}`} style={{
        background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: 10, margin: '8px 0', fontSize: 12, overflowX: 'auto', userSelect: 'text',
      }}>{bibtex.trim()}</pre>
      <Button size="tiny" icon={copied ? 'check' : 'copy'} content={copied ? 'Copied' : 'Copy BibTeX'} onClick={copy} />
      <Button size="tiny" icon="download" content="Download .bib" onClick={download} />
      {copied === false && <span role="status" style={{ marginLeft: 8, fontSize: 12 }}>Could not copy: select the text above.</span>}
    </div>
  );
};

export const HowToCite = () => <>{CITATIONS.map((citation) => <CitationEntry key={citation.file} {...citation} />)}</>;
