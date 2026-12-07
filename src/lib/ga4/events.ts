/**
 * GA4 Events Utility
 * Fetches available events from GA4 Admin API
 */

export interface GA4Event {
  name: string
  displayName: string
  description?: string
  isCustom: boolean
  isConversion: boolean
  eventName: string // GA4 event name
}

// Standard GA4 conversion events
const STANDARD_CONVERSION_EVENTS = [
  'purchase',
  'sign_up',
  'generate_lead',
  'view_item',
  'add_to_cart',
  'begin_checkout',
  'subscribe',
  'contact',
  'file_download',
  'video_start',
  'video_complete',
  'form_start',
  'form_submit',
  'search',
  'view_search_results',
  'select_content',
  'share',
  'login',
  'page_view'
]

const ADMIN_API = 'https://analyticsadmin.googleapis.com/v1beta'

/** A keyEvents / conversionEvents resource, as much of it as the picker reads. */
interface KeyEventItem {
  /** The resource path, properties/123/keyEvents/purchase. */
  name?: string
  eventName?: string
  custom?: boolean
}

/**
 * One page-following read of a key-event collection, or null if the property has no such collection.
 *
 * GA4 renamed conversion events to key events in 2024 and kept both resources on v1beta, so we ask for
 * keyEvents and let the caller retry under the old name. Both are plain GETs covered by
 * analytics.readonly, which is the only Google Analytics scope we ask a customer for.
 */
async function listKeyEvents(
  propertyId: string,
  accessToken: string,
  collection: 'keyEvents' | 'conversionEvents'
): Promise<KeyEventItem[] | null> {
  const items: KeyEventItem[] = []
  let pageToken: string | undefined

  do {
    const url = new URL(`${ADMIN_API}/properties/${propertyId}/${collection}`)
    url.searchParams.set('pageSize', '200')
    if (pageToken) url.searchParams.set('pageToken', pageToken)

    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000)
    })

    if (response.status === 404) return null
    if (!response.ok) {
      throw new Error(`Failed to fetch GA4 ${collection}: ${response.status} ${await response.text()}`)
    }

    const data = (await response.json()) as { [k in typeof collection]?: KeyEventItem[] } & { nextPageToken?: string }
    items.push(...(data[collection] || []))
    pageToken = data.nextPageToken
  } while (pageToken)

  return items
}

/**
 * The conversions a property actually defines, for the picker in Integrations settings.
 *
 * There is no "list every event" endpoint in the Admin API, so the key events are the list a
 * conversion picker can offer. An empty result stays empty, and the picker says so.
 */
export async function fetchGA4Events(
  propertyId: string,
  accessToken: string
): Promise<GA4Event[]> {
  const raw =
    (await listKeyEvents(propertyId, accessToken, 'keyEvents')) ??
    (await listKeyEvents(propertyId, accessToken, 'conversionEvents')) ??
    []

  return raw
    .map((item): GA4Event => {
      // `name` is the resource path (properties/123/keyEvents/purchase); `eventName` is what we track by.
      const eventName = item.eventName || String(item.name || '').split('/').pop() || ''
      return {
        name: eventName,
        displayName: formatEventName(eventName),
        description: getEventDescription(eventName),
        isCustom: item.custom ?? !STANDARD_CONVERSION_EVENTS.includes(eventName),
        isConversion: true,
        eventName
      }
    })
    .filter((event) => event.eventName)
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}

/**
 * Format event name for display (e.g., "sign_up" -> "Sign Up")
 */
function formatEventName(eventName: string): string {
  return eventName
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Get description for standard events
 */
function getEventDescription(eventName: string): string {
  const descriptions: Record<string, string> = {
    purchase: 'User completes a purchase',
    sign_up: 'User signs up for an account',
    generate_lead: 'User submits a lead form',
    view_item: 'User views a product/item',
    add_to_cart: 'User adds item to cart',
    begin_checkout: 'User starts checkout process',
    subscribe: 'User subscribes to a service',
    contact: 'User contacts you',
    file_download: 'User downloads a file',
    video_start: 'User starts watching a video',
    video_complete: 'User completes watching a video',
    form_start: 'User starts filling a form',
    form_submit: 'User submits a form',
    search: 'User performs a search',
    view_search_results: 'User views search results',
    select_content: 'User selects content',
    share: 'User shares content',
    login: 'User logs in',
    page_view: 'User views a page'
  }
  
  return descriptions[eventName] || 'Custom conversion event'
}
