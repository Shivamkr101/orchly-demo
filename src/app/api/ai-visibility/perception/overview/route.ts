import { route } from '@/lib/route';
import { contextBrands, envelope, rangeFrom } from '@/lib/perception/api';
import { perceptionOverview } from '@/lib/perception/queries';

/** Attributes + Objections for one brand: group stats, who AI names first per target attribute, tone per brand. */
export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws }) => {
  const sp = req.nextUrl.searchParams;
  return envelope(await perceptionOverview(db, workspaceId, sp.get('brand_id'), rangeFrom(sp), contextBrands(ws)));
});
