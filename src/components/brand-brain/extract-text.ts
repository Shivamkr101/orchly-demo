'use client';

/**
 * Text out of a file, in the browser, before upload: the server only ever receives text, so no
 * serverless function has to parse PDFs or Word files.
 *
 * The PDF worker is bundled from pdfjs-dist itself (pdf.js 4 ships it as `.min.mjs`), not loaded
 * from a CDN.
 */
export const ACCEPTED = '.pdf,.docx,.md,.markdown,.txt,.csv,.json,.html,.htm';
export const MAX_BYTES = 25 * 1024 * 1024;

export async function extractText(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    const pdf = await pdfjs.getDocument(new Uint8Array(await file.arrayBuffer())).promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
    }
    return pages.join('\n\n');
  }
  if (ext === 'docx') {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return value;
  }
  if (ext === 'html' || ext === 'htm') {
    const doc = new DOMParser().parseFromString(await file.text(), 'text/html');
    return doc.body?.innerText ?? '';
  }
  return file.text();
}
