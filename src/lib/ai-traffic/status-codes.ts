import type { BadgeTone } from '@/components/ui/badge'

/**
 * HTTP status codes as AI Traffic explains them: what the bot got back and what to do about it.
 * One place for the Traffic log's status chips and the Analytics "Crawl responses" card, so a code
 * reads and colours the same in both.
 */

export interface StatusInfo {
  /** Short standard name, e.g. "Not Found". */
  name: string
  /** What happened, in plain words. */
  meaning: string
  /** What to do, if anything. */
  action: string
}

const STATUS: Record<number, StatusInfo> = {
  200: { name: 'OK', meaning: 'The bot got the page.', action: 'No action needed.' },
  201: { name: 'Created', meaning: 'The request created something.', action: 'No action needed.' },
  204: { name: 'No Content', meaning: 'The request succeeded but returned nothing to read.', action: 'No action needed unless this should be a page.' },
  206: { name: 'Partial Content', meaning: 'The bot asked for part of the file and got it, as crawlers do with large pages and media.', action: 'No action needed.' },
  301: { name: 'Moved Permanently', meaning: 'The page has moved to a new URL for good.', action: 'Point internal links and your sitemap at the new URL, so bots stop taking the extra hop.' },
  302: { name: 'Found', meaning: 'The page is temporarily at another URL.', action: 'Fine for a short-lived move. If it is permanent, make it a 301.' },
  304: { name: 'Not Modified', meaning: 'The page has not changed since the bot last fetched it.', action: 'No action needed. Caching is working.' },
  307: { name: 'Temporary Redirect', meaning: 'The page is temporarily at another URL.', action: 'Fine for a short-lived move. If it is permanent, make it a 308.' },
  308: { name: 'Permanent Redirect', meaning: 'The page has moved to a new URL for good.', action: 'Point internal links and your sitemap at the new URL, so bots stop taking the extra hop.' },
  400: { name: 'Bad Request', meaning: 'Your server could not understand the request.', action: 'Check the URLs bots are requesting; they may come from malformed links.' },
  401: { name: 'Unauthorized', meaning: 'The page needs a login.', action: 'If the page should be public, remove the login requirement.' },
  403: { name: 'Forbidden', meaning: 'Your server refused the bot.', action: 'If you want AI to read this page, allow the bot in your firewall, CDN or bot protection.' },
  404: { name: 'Not Found', meaning: 'The page does not exist.', action: 'Redirect the URL to the right page, or remove the links that point to it.' },
  405: { name: 'Method Not Allowed', meaning: 'The URL does not accept this kind of request.', action: 'Usually an API or form endpoint, not a page. No action unless it should be readable.' },
  410: { name: 'Gone', meaning: 'The page was removed on purpose.', action: 'No action needed if intended. Otherwise redirect it to a relevant page.' },
  429: { name: 'Too Many Requests', meaning: 'Your server rate-limited the bot.', action: 'If you want AI to read your site, raise the limit for this bot.' },
  500: { name: 'Internal Server Error', meaning: 'Your server failed while building the page.', action: 'Check your server logs for this URL.' },
  502: { name: 'Bad Gateway', meaning: 'A server in front of your site got a bad response from it.', action: 'Check your hosting and CDN setup.' },
  503: { name: 'Service Unavailable', meaning: 'Your server was down or overloaded.', action: 'Check uptime and load around these visits.' },
  504: { name: 'Gateway Timeout', meaning: 'Your server took too long to answer.', action: 'Check page speed and server timeouts.' },
}

/** Name, meaning and advice for a code; unknown codes get a generic reading of their class. */
export function statusInfo(code: number | null | undefined): StatusInfo {
  if (!code) return { name: 'Unknown', meaning: 'No status was recorded.', action: 'No action needed.' }
  return STATUS[code] ?? { name: `HTTP ${code}`, meaning: `${statusClass(code).label} response.`, action: 'Check your server logs for this URL.' }
}

export interface StatusClass {
  key: '2xx' | '3xx' | '4xx' | '5xx'
  label: string
  tone: BadgeTone
}

const CLASSES: StatusClass[] = [
  { key: '2xx', label: 'Success', tone: 'green' },
  { key: '3xx', label: 'Redirect', tone: 'blue' },
  { key: '4xx', label: 'Client error', tone: 'orange' },
  { key: '5xx', label: 'Server error', tone: 'red' },
]

/** The class a code belongs to: success, redirect, client error, or server error. */
export function statusClass(code: number | null | undefined): StatusClass {
  const i = Math.min(Math.max(Math.floor((code || 500) / 100) - 2, 0), 3)
  return CLASSES[i]
}

/** Every class, in order: for legends and stacked bars. */
export const STATUS_CLASSES = CLASSES
