import { NextResponse } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { BrowserUnavailableError } from '@/lib/browser';
import { renderReportPdf } from '@/lib/reports/pdf';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { findSharedReport } from '@/lib/reports/shared/find';
import { limitWindow, spendLimitResponse, type Window } from '@/lib/rate-limit/spend';
import { requestIp } from '@/lib/security/request-ip';

// Eleven slides at ten-odd seconds each.
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

// A person downloads a report once or twice; a loop would hold a browser for minutes per call.
const PER_REPORT: Window = [3, '10 m'];
const PER_IP: Window = [6, '10 m'];

/**
 * GET /api/shared-reports/<token>/pdf  -> the shared report as a PDF download.
 *
 * Public: the unguessable share token is the credential, checked exactly as the report data route
 * checks it. The check comes before the browser launch, the most expensive thing an anonymous
 * caller can start here, so a bad or expired token costs one lookup. Renders are then limited per
 * report and per caller address.
 */
export const GET = route({
  access: 'public', params: z.object({ token: z.string() }),
}, async ({ req, params: { token } }) => {
  const report = await findSharedReport(getSupabaseAdmin(), token);
  const ip = requestIp(req.headers);
  const [byReport, byIp] = await Promise.all([
    limitWindow('orchly:pdf:rl:report', report.id, PER_REPORT),
    ip ? limitWindow('orchly:pdf:rl:ip', ip, PER_IP) : { ok: true, reset: 0 },
  ]);
  const refused = !byReport.ok ? byReport : !byIp.ok ? byIp : null;
  if (refused) return spendLimitResponse({ ok: false, reset: refused.reset });
  const { pdf, filename } = await renderReportPdf(token).catch((e) => {
    throw e instanceof BrowserUnavailableError ? new RouteError(503, 'PDF export is not available on this Orchly install.') : e;
  });
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(pdf.byteLength),
    },
  });
});
