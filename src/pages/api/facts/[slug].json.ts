import type { APIRoute, GetStaticPaths } from 'astro';
import { facts, factRecord, changesFor, type Fact } from '../../../lib/data';

export const getStaticPaths: GetStaticPaths = async () =>
  (await facts()).map((f) => ({ params: { slug: f.id }, props: { f } }));

export const GET: APIRoute = ({ props }) => {
  const f = (props as { f: Fact }).f;
  return Response.json({ ...factRecord(f), review_history: changesFor(`facts/${f.id}`) });
};
