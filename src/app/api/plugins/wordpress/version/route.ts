import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import { publicEnv } from '@/lib/public-env';
import { readPluginMeta } from '@/lib/wordpress/package';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/plugins/wordpress/version
 *
 * Public. Installed plugins ask this (through WordPress's update check) whether a newer build exists,
 * so sites get "update available" on their Plugins screen like any other plugin. `sha256` is checked by
 * the plugin before it installs the download.
 */
export const GET = route({ access: 'public' }, async ({ req }) => {
  const meta = readPluginMeta();
  const origin = (publicEnv().appUrl || req.nextUrl.origin).replace(/\/+$/, '');
  return NextResponse.json(
    {
      version: meta.version,
      download_url: `${origin}/api/plugins/wordpress/download`,
      sha256: meta.sha256,
      requires: meta.requires,
      requires_php: meta.requiresPhp,
      tested: meta.tested,
      last_updated: meta.lastUpdated,
      sections: { description: meta.descriptionHtml, changelog: meta.changelogHtml },
    },
    { headers: { 'Cache-Control': 'public, max-age=300' } },
  );
});
