import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import { pluginPackage } from '@/lib/wordpress/package';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/plugins/wordpress/download
 *
 * Public: the plugin contains nothing about any workspace (the key is pasted in WordPress), and
 * WordPress's updater downloads from here without a session. It takes no workspace slug: looking one
 * up would only leak whether the slug exists.
 */
export const GET = route({ access: 'public' }, async () => {
  const { zip, sha256, version } = await pluginPackage();
  return new NextResponse(new Uint8Array(zip), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="orchly.zip"',
      'Content-Length': String(zip.length),
      'Cache-Control': 'no-store',
      'X-Orchly-Plugin-Version': version,
      'X-Orchly-Plugin-Sha256': sha256,
    },
  });
});
