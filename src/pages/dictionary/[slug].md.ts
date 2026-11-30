import type { APIRoute, GetStaticPaths } from 'astro';
import { terms, termMarkdown, type Term } from '../../lib/data';

export const getStaticPaths: GetStaticPaths = async () =>
  (await terms()).map((t) => ({ params: { slug: t.id }, props: { t } }));

export const GET: APIRoute = ({ props }) =>
  new Response(termMarkdown((props as { t: Term }).t), { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
