import type { APIRoute, GetStaticPaths } from 'astro';
import { facts, factMarkdown, type Fact } from '../../lib/data';

export const getStaticPaths: GetStaticPaths = async () =>
  (await facts()).map((f) => ({ params: { slug: f.id }, props: { f } }));

export const GET: APIRoute = ({ props }) =>
  new Response(factMarkdown((props as { f: Fact }).f), { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
