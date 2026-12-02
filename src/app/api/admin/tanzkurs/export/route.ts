import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { recordAudit } from '@/server/audit';
import { authorize } from '@/server/auth/rbac';
import { buildDancePairList } from '@/server/dance/admin';
import { logUnexpected } from '@/server/logger';

/** Paarliste des Tanzkurses als Datei – nur für Admins, wie die übrigen Exporte. */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({ format: z.enum(['csv', 'xlsx']) });

export async function GET(request: Request): Promise<NextResponse> {
  const auth = await authorize(['ADMIN']);
  if (!auth.ok) return new NextResponse(null, { status: 404 });

  const parsed = querySchema.safeParse({ format: new URL(request.url).searchParams.get('format') });
  if (!parsed.success) return NextResponse.json({ error: 'Ungültiges Format' }, { status: 400 });

  const limit = checkRateLimit(`export:${auth.user.id}`, RATE_LIMITS.export);
  if (!limit.allowed) {
    return NextResponse.json({ error: 'Zu viele Exporte' }, { status: 429, headers: { 'retry-after': String(limit.retryAfterSeconds) } });
  }

  try {
    const result = await buildDancePairList(parsed.data.format);

    await recordAudit({
      actor: auth.user,
      action: 'EXPORT_DOWNLOADED',
      entityType: 'Export',
      entityId: `tanzkurs.${parsed.data.format}`,
      summary: `Tanzkurs-Paarliste als ${parsed.data.format} mit ${result.rowCount} Zeilen`,
    });

    return new NextResponse(new Uint8Array(result.body), {
      status: 200,
      headers: {
        'content-type': result.contentType,
        'content-length': String(result.body.byteLength),
        'content-disposition': `attachment; filename="${result.filename}"`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    const errorId = logUnexpected('danceExport', error);
    return NextResponse.json({ error: 'Export fehlgeschlagen', errorId }, { status: 500 });
  }
}
