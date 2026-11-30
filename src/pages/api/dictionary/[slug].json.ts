import type { APIRoute, GetStaticPaths } from 'astro';
import { terms, termRecord, changesFor, type Term } from '../../../lib/data';

export const getStaticPaths: GetStaticPaths = async () =>
  (await terms()).map((t) => ({ params: { slug: t.id }, props: { t } }));

export const GET: APIRoute = ({ props }) => {
  const t = (props as { t: Term }).t;
  return Response.json({ ...termRecord(t), review_history: changesFor(`dictionary/${t.id}`) });
};
