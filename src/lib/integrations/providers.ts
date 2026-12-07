/**
 * Every app a workspace can connect: how it connects, and how its drawer in Settings presents it.
 * Community registers the data sources below; paid features register their apps (agent tools,
 * publishing, code) from ee/client.ts. A later registration with the same id replaces an earlier
 * one, so a paid feature can describe a shared app (WordPress) by everything it does there.
 */
import type * as React from 'react';
import { createRegistry } from '@/lib/edition/registry';
import type { Connection } from '@/lib/integration-service';
import { BingLogo, GoogleAnalyticsLogo, GoogleSearchConsoleLogo, WordPressLogo } from '@/components/ui/provider-logos';

type ProviderCategory = 'data' | 'cms' | 'productivity' | 'marketing' | 'other';
export type IntegrationAccess = 'read' | 'write' | 'read-write';

interface ProviderField {
  name: string;
  label: string;
  type: 'text' | 'password' | 'number' | 'select';
  placeholder?: string;
  required?: boolean;
  options?: { value: string; label: string }[];
  helpText?: string;
}

/**
 * What the drawer says about an app. `examples` feed the illustration at its top, so write them as
 * something a person would type, short enough for one line.
 */
export interface IntegrationAbout {
  /** Shown under the name. One line. */
  tagline: string;
  /** Groups the app in the aside ("Search data", "Publishing"). */
  category: string;
  access: IntegrationAccess;
  /** Two or three sentences: what connecting it unlocks. */
  overview: string;
  /** What Orchly does with it, one short line each. */
  uses: string[];
  /** Two or three things to ask once connected. The drawer's hero shows up to three. */
  examples: string[];
  /** The app's own site, for the resources list. */
  website?: string;
  /** Its setup guide. Apps without one link to the integrations overview. */
  guide?: string;
}

export interface ConnectSectionProps {
  provider: IntegrationProvider;
  workspaceId: string;
  /** This provider's connections in the workspace. */
  connections: Connection[];
  /** After connecting or reconnecting: reload the connection list. */
  onChanged: () => Promise<void>;
  onDisconnect: (connection: Connection) => void;
}

export interface IntegrationProvider {
  id: string;
  name: string;
  category: ProviderCategory;
  logo: React.FC<React.SVGProps<SVGSVGElement>>;
  description: string;
  /** 'mcp': a curated MCP server, connected by its own sign-in. */
  authType: 'oauth' | 'api_key' | 'mcp';
  /** What an API-key connection asks for. */
  fields?: ProviderField[];
  allowMultipleConnections?: boolean;
  about?: IntegrationAbout;
  /** Replaces the drawer's connect form, for apps that connect another way (an app install, an MCP sign-in). */
  ConnectSection?: React.ComponentType<ConnectSectionProps>;
  /** Its ConnectSection lists and removes connections itself, so the drawer opens on none of them. */
  listsOwnConnections?: boolean;
  /** Each person connects their own account. */
  personal?: boolean;
  /** Starts a fresh sign-in; without it, reconnecting goes through the OAuth start function. */
  reconnect?: (workspaceId: string) => Promise<void>;
}

export const integrationProviders = createRegistry<IntegrationProvider>();

/** The current definition of each provider, in the order first registered. */
export function listProviders(): IntegrationProvider[] {
  const byId = new Map<string, IntegrationProvider>();
  for (const p of integrationProviders.list()) byId.set(p.id, p);
  return [...byId.values()];
}

export function providerOf(id: string): IntegrationProvider | undefined {
  let found: IntegrationProvider | undefined;
  for (const p of integrationProviders.list()) if (p.id === id) found = p;
  return found;
}

export const INTEGRATIONS_OVERVIEW_URL = 'https://orchly.ai/help/integrations-overview/';

export const ACCESS_LABEL: Record<IntegrationAccess, string> = {
  read: 'Read only',
  write: 'Write only',
  'read-write': 'Read and write',
};

/** The drawer copy for a provider, or a neutral one built from its description. */
export function aboutOf(provider: IntegrationProvider): IntegrationAbout {
  return provider.about ?? {
    tagline: provider.description,
    category: 'Integration',
    access: 'read',
    overview: provider.description,
    uses: [],
    examples: [],
  };
}

export const HELP_URL = 'https://orchly.ai/help';

export const wordpressProvider: IntegrationProvider = {
  id: 'wordpress',
  name: 'WordPress',
  category: 'cms',
  logo: WordPressLogo,
  description: 'Track AI crawler and AI referral visits through the Orchly plugin.',
  // Connected by the plugin with a key from /api/plugins/wordpress, so the drawer shows
  // WordPressConnectCard instead of a form, and there is one connection per workspace.
  authType: 'api_key',
  listsOwnConnections: true,
  about: {
    tagline: 'Track AI crawler and AI referral visits through the Orchly plugin.',
    category: 'Site tracking',
    access: 'read',
    overview:
      'The Orchly plugin connects your WordPress site and reports every visit from AI crawlers and AI assistants to AI Traffic, with no code to add.',
    uses: ['Track AI crawler visits', 'Track visits referred by AI assistants'],
    examples: ['Which AI crawlers visited this week?', 'Which pages does ChatGPT send people to?'],
    website: 'https://wordpress.org',
    guide: `${HELP_URL}/connect-wordpress/`,
  },
};

integrationProviders.register(
  {
    id: 'google_search_console',
    name: 'Google Search Console',
    category: 'productivity',
    logo: GoogleSearchConsoleLogo,
    description: 'Access Google Search Console data for SEO insights',
    authType: 'oauth',
    about: {
      tagline: 'Clicks, impressions and rankings from Google Search.',
      category: 'Search data',
      access: 'read',
      overview:
        'Brings your Google Search performance into Orchly. Organic dashboards and indexing checks run on it, and it shows the pages and queries worth working on.',
      uses: ['Organic traffic dashboards', 'Indexing and coverage checks', 'Pages losing clicks'],
      examples: ['Which pages lost the most clicks this week?', 'Find queries where we rank 5 to 15', 'Why did impressions drop on /pricing?'],
      website: 'https://search.google.com/search-console',
      guide: `${HELP_URL}/connect-google-search-console/`,
    },
  },
  {
    id: 'bing_webmaster_tools',
    name: 'Bing Webmaster Tools',
    category: 'productivity',
    logo: BingLogo,
    description: 'Track Bing indexing and submit URLs instantly. Also feeds Copilot and ChatGPT Search.',
    authType: 'oauth',
    about: {
      tagline: 'Bing search performance, plus instant URL submission.',
      category: 'Search data',
      access: 'read-write',
      overview:
        'Adds Bing, which also feeds Copilot and ChatGPT Search. Orchly reads your Bing performance and can submit new or updated pages for crawling right away.',
      uses: ['Bing clicks and impressions', 'Submit URLs for instant crawling', 'Indexing status on Bing'],
      examples: ['Submit my new article to Bing', 'Which pages get Bing traffic but not Google?', 'Which of our pages are not indexed on Bing?'],
      website: 'https://www.bing.com/webmasters',
    },
  },
  {
    id: 'google_analytics',
    name: 'Google Analytics',
    category: 'productivity',
    logo: GoogleAnalyticsLogo,
    description: 'Track AI referral traffic, conversions, and user behavior from Google Analytics',
    authType: 'oauth',
    allowMultipleConnections: true,
    about: {
      tagline: 'Sessions, conversions and revenue from your site.',
      category: 'Web analytics',
      access: 'read',
      overview:
        'Connects a GA4 property so Orchly can see what happens after the click: which AI and search visits convert, and which pages earn revenue.',
      uses: ['AI referral traffic and conversions', 'Revenue by landing page', 'Conversion events you choose'],
      examples: ['How much AI referral traffic converted last month?', 'Which blog posts drive sign-ups?', 'Compare ChatGPT and Perplexity referrals this quarter'],
      website: 'https://analytics.google.com',
      guide: `${HELP_URL}/connect-google-analytics/`,
    },
  },
  wordpressProvider,
);
