/**
 * The parts of a scraped page the topic generator reads, kept small so the model call stays cheap.
 */
import type { CompetitorBrand } from './topics-generator';

/**
 * Trim the page content to what the mode needs. The two fast modes get headings plus the main
 * body text, capped lower, because their prompt size is what made them slow; the others get the
 * content as is, capped at 100k characters.
 */
export function extractRelevantContent(htmlContent: string, mode: string): string {
  if (!htmlContent) return '';

  if (mode === 'prompts-batch') {
    const combined = extractHeadings(htmlContent) + '\n\n' + extractFirstSections(htmlContent, 30000);
    return combined.substring(0, 40000);
  }

  if (mode === 'topics-only') {
    const combined = extractHeadings(htmlContent) + '\n\n' + extractFirstSections(htmlContent, 50000);
    return combined.substring(0, 60000);
  }

  return htmlContent.substring(0, 100000);
}

/** H1-H3 text, one per line. */
export function extractHeadings(html: string): string {
  const headingRegex = /<h[1-3][^>]*>([^<]+)<\/h[1-3]>/gi;
  const headings: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = headingRegex.exec(html)) !== null) {
    headings.push(match[1].trim());
  }
  return headings.join('\n');
}

/**
 * Paragraph and section text from the main content area (main, article, or a content-classed div,
 * falling back to body), with scripts, styles, nav, header and footer removed and tags stripped.
 */
export function extractFirstSections(html: string, maxChars: number): string {
  let cleanHtml = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  cleanHtml = cleanHtml.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');

  const contentPatterns = [
    /<main[^>]*>([\s\S]*?)<\/main>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<div[^>]*class="[^"]*(?:content|post|entry|article)[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
  ];

  let mainContent = '';
  for (const pattern of contentPatterns) {
    const match = cleanHtml.match(pattern);
    if (match && match[1].length > mainContent.length) {
      mainContent = match[1];
    }
  }

  if (!mainContent) {
    const bodyMatch = cleanHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    mainContent = bodyMatch ? bodyMatch[1] : cleanHtml;
  }

  mainContent = mainContent.replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, '');
  mainContent = mainContent.replace(/<header[^>]*>[\s\S]*?<\/header>/gi, '');
  mainContent = mainContent.replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, '');

  const paragraphs = mainContent.match(/<p[^>]*>([^<]+)<\/p>/gi) || [];
  const sections = mainContent.match(/<section[^>]*>([\s\S]{0,2000})<\/section>/gi) || [];

  let extracted = [...paragraphs, ...sections].join('\n\n');
  extracted = extracted.replace(/<[^>]+>/g, ' ');
  extracted = extracted.replace(/\s+/g, ' ').trim();

  return extracted.substring(0, maxChars);
}

/** Competitors across all topics, first occurrence of each domain kept. */
export function dedupeCompetitors(topics: Array<{ competitorBrands?: CompetitorBrand[] }>): CompetitorBrand[] {
  return topics
    .flatMap((t) => t.competitorBrands || [])
    .filter((c, i, a) => a.findIndex((other) => other.domain === c.domain) === i);
}
