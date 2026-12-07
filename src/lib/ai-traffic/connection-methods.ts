/**
 * AI-traffic tracking methods — the catalog of ways a site can feed AI-bot / AI-referral traffic into
 * Orchly. Single source of truth shared by the Analytics config drawer (AITrafficMonitor) and the
 * AI-Traffic Settings page, so the setup steps / fields never drift between the two surfaces.
 */

export interface ConnectionMethod {
  id: string
  name: string
  description: string
  icon: string
  /** How this method captures traffic — drives the "how it works" copy on the Settings page. */
  captures: 'bots+humans' | 'humans'
  fields: {
    name: string
    label: string
    type: 'text' | 'password'
    placeholder: string
    required: boolean
    help?: string
  }[]
  setupSteps: {
    title: string
    description: string
    code?: string
  }[]
}

export const CONNECTION_METHODS: ConnectionMethod[] = [
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    description: 'Track all traffic through Cloudflare Workers',
    icon: '/provider-logos/cloudflare.svg',
    captures: 'bots+humans',
    // Token only. Zone ID, Account ID and domain all come back from one `zones` call, so asking
    // the user to copy three identifiers out of the dashboard was transcription work that failed
    // opaquely when a 32-char hex id was mistyped. The drawer discovers the sites and shows a picker.
    fields: [
      { name: 'apiToken', label: 'API Token', type: 'password', placeholder: 'Enter your API token', required: true },
    ],
    setupSteps: [
      {
        title: 'Get API Token',
        description: 'Go to Cloudflare Dashboard → My Profile → API Tokens → Create Token. Use the "Edit Cloudflare Workers" template.'
      },
      {
        title: 'Pick your site',
        description: 'Paste the token below. We read the sites it can manage and you choose one, so there are no IDs to copy.'
      },
      {
        title: 'Deploy',
        description: 'Click "Deploy Integration" and we install a Worker on that site to track AI bots and AI-referred visitors.'
      }
    ]
  },
  {
    id: 'vercel',
    name: 'Vercel',
    description: 'Track traffic on Vercel-hosted applications',
    icon: '/provider-logos/vercel.svg',
    captures: 'bots+humans',
    fields: [
      { name: 'apiToken', label: 'Vercel API Token', type: 'password', placeholder: 'Enter your API token', required: true, help: 'Token needs Full Access scope' },
      { name: 'teamId', label: 'Team ID (Optional)', type: 'text', placeholder: 'team_...', required: false, help: 'Leave empty if using personal account' },
      { name: 'projectId', label: 'Project Name', type: 'text', placeholder: 'my-nextjs-app', required: true, help: 'Your Vercel project name (not the ID)' }
    ],
    setupSteps: [
      {
        title: 'Create API Token',
        description: 'Go to Vercel Dashboard → Settings → Tokens → Create. Select "Full Access" scope and copy the token.'
      },
      {
        title: 'Find Project Name',
        description: 'Go to your Vercel project. The project name is shown in the URL: vercel.com/[team]/[project-name]. Use just the project name.'
      },
      {
        title: 'Commit the Middleware',
        description: 'We set ORCHLY_API_KEY on your project and give you a middleware.ts file. Commit it to your repository; your next deploy starts tracking. We never deploy to your project.'
      }
    ]
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    description: 'Connect your site with the Orchly plugin',
    icon: '/provider-logos/wordpress.png',
    captures: 'bots+humans',
    // No fields: the drawer renders WordPressConnectCard, which issues the key itself.
    fields: [],
    setupSteps: [
      {
        title: 'Generate a key',
        description: 'Orchly shows it once. Copy it before you leave the page.'
      },
      {
        title: 'Install the plugin',
        description: 'Download it, then in WordPress go to Plugins, Add New, Upload Plugin.'
      },
      {
        title: 'Paste the key in WordPress under Orchly',
        description: 'Open Orchly in the WordPress menu, paste the key and click Connect.'
      }
    ]
  },
  {
    id: 'framer',
    name: 'Framer',
    description: 'Add tracking snippet to your Framer site',
    icon: '/provider-logos/framer.png',
    captures: 'humans',
    fields: [
      { name: 'siteUrl', label: 'Site URL', type: 'text', placeholder: 'https://yoursite.framer.website', required: true }
    ],
    setupSteps: [
      {
        title: 'Generate API Key',
        description: 'Click the button below to generate your unique API key and tracking snippet.'
      },
      {
        title: 'Copy Tracking Snippet',
        description: 'Copy the tracking snippet that will be displayed after generating your API key.'
      },
      {
        title: 'Add to Framer',
        description: 'In Framer, go to Project Settings → Custom Code → Head section. Paste the snippet and publish your site.'
      },
      {
        title: 'Note on Bot Tracking',
        description: 'Framer only supports client-side JavaScript, so we can track human visitors but not AI bots (bots don\'t execute JavaScript). You\'ll still get valuable human traffic analytics!'
      }
    ]
  },
  {
    id: 'webflow',
    name: 'Webflow',
    description: 'Add tracking snippet to your Webflow site',
    icon: '/provider-logos/webflow.svg',
    captures: 'humans',
    fields: [
      { name: 'siteUrl', label: 'Site URL', type: 'text', placeholder: 'https://yoursite.webflow.io', required: true }
    ],
    setupSteps: [
      {
        title: 'Generate API Key',
        description: 'Click the button below to generate your unique API key and tracking snippet.'
      },
      {
        title: 'Copy Tracking Snippet',
        description: 'Copy the tracking snippet that will be displayed after generating your API key.'
      },
      {
        title: 'Add to Webflow',
        description: 'In Webflow, go to Project Settings → Custom Code → Head Code section. Paste the snippet and publish your site.'
      },
      {
        title: 'Note on Bot Tracking',
        description: 'Webflow only supports client-side JavaScript, so we can track human visitors but not AI bots (bots don\'t execute JavaScript). You\'ll still get valuable human traffic analytics!'
      }
    ]
  },
  {
    id: 'squarespace',
    name: 'Squarespace',
    description: 'Track AI referral traffic on your Squarespace site',
    icon: '/provider-logos/squarespace-favicon.png',
    captures: 'humans',
    fields: [
      { name: 'siteUrl', label: 'Site URL', type: 'text', placeholder: 'https://yoursite.com', required: true }
    ],
    setupSteps: [
      {
        title: 'Connect Google Analytics',
        description: 'Squarespace is fully hosted, so AI referral traffic is captured through Google Analytics. Connect GA4 to track visitors who arrive from ChatGPT, Perplexity and Copilot.'
      }
    ]
  },
  {
    id: 'wix',
    name: 'Wix',
    description: 'Track AI referral traffic on your Wix site',
    icon: '/provider-logos/wix-favicon.png',
    captures: 'humans',
    fields: [
      { name: 'siteUrl', label: 'Site URL', type: 'text', placeholder: 'https://yoursite.com', required: true }
    ],
    setupSteps: [
      {
        title: 'Connect Google Analytics',
        description: 'Wix is fully hosted, so AI referral traffic is captured through Google Analytics. Connect GA4 to track visitors who arrive from ChatGPT, Perplexity and Copilot.'
      }
    ]
  },
  {
    id: 'ghost',
    name: 'Ghost',
    description: 'Track AI referral traffic on your Ghost site',
    icon: '/provider-logos/ghost.png',
    captures: 'humans',
    fields: [
      { name: 'siteUrl', label: 'Site URL', type: 'text', placeholder: 'https://yoursite.com', required: true }
    ],
    setupSteps: [
      {
        title: 'Connect Google Analytics',
        description: 'Ghost (Pro) is hosted, so AI referral traffic is captured through Google Analytics. Connect GA4 to track readers who arrive from ChatGPT, Perplexity and Copilot.'
      }
    ]
  },
  {
    // GA4 is the fallback for sites that cannot run server-side code (Framer, Webflow, Squarespace,
    // Wix). It reads AI-referral sessions GA already collects, so there is nothing to deploy.
    //
    // It is an explicit choice, never inferred from a GA connection: GA is also connected for
    // organic analytics, which must not take over AI-traffic tracking.
    id: 'google_analytics',
    name: 'Google Analytics',
    description: 'Use AI-referral sessions GA4 already collects. No code to deploy.',
    icon: '/provider-logos/google-analytics.webp',
    captures: 'humans',
    fields: [],
    setupSteps: [
      {
        title: 'Connect Google Analytics',
        description: 'Connect GA4 in Settings → Integrations and choose the property for this site. If it is already connected, you are set.',
      },
      {
        title: 'Use it for AI traffic',
        description: 'Selecting this makes GA4 the tracking source for this workspace. It replaces any other active method.',
      },
      {
        title: 'What you get',
        description: 'Humans arriving from ChatGPT, Perplexity and other AI assistants. AI bots do not run JavaScript, so GA4 cannot see them. Pair with Cloudflare if you need bot crawls too.',
      },
    ],
  },
]

export const CONNECTION_METHODS_BY_ID = Object.fromEntries(
  CONNECTION_METHODS.map((m) => [m.id, m])
) as Record<string, ConnectionMethod>

/**
 * Methods that capture traffic via Google Analytics (fully-hosted, JS-only platforms — Framer, Webflow,
 * Squarespace, Wix, Shopify, Ghost). The config drawer routes these through the GA4 connect flow instead
 * of deploying edge/server tracking.
 */
export const GA_BASED_METHOD_IDS = new Set(
  CONNECTION_METHODS.filter((m) => m.captures === 'humans').map((m) => m.id)
)
