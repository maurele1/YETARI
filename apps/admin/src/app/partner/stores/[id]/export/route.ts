import { partnerDownload } from '../../../../../lib/api';

/** Catalogue export (CSV or Excel), streamed from the API with the partner's session. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const format = new URL(req.url).searchParams.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  return partnerDownload(`/v1/partner/stores/${encodeURIComponent(id)}/catalogue/export?format=${format}`);
}
