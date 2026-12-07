/**
 * Which edition this build is: NEXT_PUBLIC_ORCHLY_EDITION=cloud selects Orchly Cloud; anything else,
 * unset included, is the community edition. Inlined at build time so client and server agree. A build
 * setting, unlike lib/public-env.ts, because it selects code and Orchly Cloud is built on its own.
 */
export type Edition = 'community' | 'cloud';

export function editionFrom(value: string | undefined): Edition {
  return value?.trim().toLowerCase() === 'cloud' ? 'cloud' : 'community';
}

const EDITION: Edition = editionFrom(process.env.NEXT_PUBLIC_ORCHLY_EDITION);

/** Orchly Cloud: plans, billing and Orchly's own business tools are active. */
export const isCloud = EDITION === 'cloud';

/** For a route that exists only on Orchly Cloud: a 404 elsewhere, null on Cloud. */
export function cloudOnly(): Response | null {
  return isCloud ? null : Response.json({ error: 'Not found' }, { status: 404 });
}
