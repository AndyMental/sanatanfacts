/**
 * Marketing desk.
 *  kit.list (marketeers)            ready-to-use reels, images and messages
 *  kit.save / kit.remove (admins)   manage the kit
 *  idea.list / idea.add             marketeers see their own ideas; administrators see everyone's (the queue to execute)
 *  idea.status (admins)             new → planned → done / declined, with a note back to the marketeer
 *  proof.list / proof.add           "what I promoted, where", with screenshot proof; administrators see all
 * Files are uploaded first (/api/admin/upload) and referenced here by path.
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { Cred, guard, json, mgetJson, auditCmds, newId } from '../../../lib/admin';
import { redis } from '../../../lib/store';
import type { Idea, KitItem, Proof } from '../../../lib/roles';
export const prerender = false;

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const File = z.object({ path: z.string().regex(/^(kit|ideas|proofs)\/[A-Za-z0-9_./ -]{1,300}$/), name: z.string().max(200), type: z.string().max(100), size: z.number().int().min(0) });
const Body = z.discriminatedUnion('op', [
  z.object({ credential: Cred, op: z.literal('kit.list') }),
  z.object({ credential: Cred, op: z.literal('kit.save'), id: Id.optional(), title: z.string().trim().min(3).max(120), kind: z.enum(['reel', 'image', 'message', 'other']), text: z.string().trim().max(4000).default(''), files: z.array(File).max(10).default([]) }),
  z.object({ credential: Cred, op: z.literal('kit.remove'), id: Id }),
  z.object({ credential: Cred, op: z.literal('idea.list') }),
  z.object({ credential: Cred, op: z.literal('idea.add'), text: z.string().trim().min(10).max(4000), files: z.array(File).max(10).default([]) }),
  z.object({ credential: Cred, op: z.literal('idea.status'), id: Id, status: z.enum(['new', 'planned', 'done', 'declined']), note: z.string().trim().max(1000).default('') }),
  z.object({ credential: Cred, op: z.literal('proof.list') }),
  z.object({ credential: Cred, op: z.literal('proof.add'), where: z.string().trim().min(2).max(80), url: z.string().url().max(500).regex(/^https?:\/\//i).optional().or(z.literal('')), text: z.string().trim().max(2000).default(''), kit: Id.optional(), files: z.array(File).min(1, 'Please attach a screenshot as proof.').max(10) }),
]);

async function list<T>(zset: string, key: string) {
  const [ids] = await redis<string[]>(['ZREVRANGE', zset, 0, 999]);
  return (await mgetJson<T>((ids ?? []).map((i) => `${key}:${i}`))).filter((x): x is T => !!x);
}
const own = (files: { path: string }[], area: string, c: string) => files.every((f) => f.path.startsWith(`${area}/${c}/`));

export const POST: APIRoute = async ({ request }) => {
  const g = await guard(request, Body, 'market');
  if ('error' in g) return g.error;
  const { a, body } = g;
  const c = a.who.contributor;
  const now = new Date().toISOString();

  switch (body.op) {
    case 'kit.list': return json(200, { items: await list<KitItem>('kit', 'kit'), canEdit: a.canRunMarketing });
    case 'kit.save': {
      if (!a.canRunMarketing) return json(403, { error: 'Administrators only.' });
      if (!body.files.every((f) => f.path.startsWith('kit/'))) return json(400, { error: 'Kit files must be uploaded to the kit.' });
      const id = body.id ?? newId();
      const item: KitItem = { id, title: body.title, kind: body.kind, text: body.text, files: body.files, at: now, by: c };
      await redis(['SET', `kit:${id}`, JSON.stringify(item)], ['ZADD', 'kit', Date.now(), id], ...auditCmds(a, body.id ? 'kit.edit' : 'kit.add', `kit:${id}`, body.title));
      return json(200, { item });
    }
    case 'kit.remove':
      if (!a.canRunMarketing) return json(403, { error: 'Administrators only.' });
      await redis(['DEL', `kit:${body.id}`], ['ZREM', 'kit', body.id], ...auditCmds(a, 'kit.remove', `kit:${body.id}`));
      return json(200, { removed: body.id });
    case 'idea.list': {
      const all = await list<Idea>('ideas', 'idea');
      return json(200, { items: a.canRunMarketing ? all : all.filter((i) => i.contributor === c), all: a.canRunMarketing });
    }
    case 'idea.add': {
      if (!own(body.files, 'ideas', c)) return json(400, { error: 'Please upload the files again.' });
      const idea: Idea = { id: newId(), contributor: c, name: a.who.name, text: body.text, files: body.files, at: now, status: 'new' };
      await redis(['SET', `idea:${idea.id}`, JSON.stringify(idea)], ['ZADD', 'ideas', Date.now(), idea.id], ...auditCmds(a, 'idea.add', `idea:${idea.id}`));
      return json(201, { item: idea });
    }
    case 'idea.status': {
      if (!a.canRunMarketing) return json(403, { error: 'Administrators only.' });
      const [i] = await mgetJson<Idea>([`idea:${body.id}`]);
      if (!i) return json(404, { error: 'Idea not found' });
      const next: Idea = { ...i, status: body.status, by: c, ...(body.note ? { note: body.note } : {}) };
      await redis(['SET', `idea:${i.id}`, JSON.stringify(next)], ...auditCmds(a, `idea.${body.status}`, `idea:${i.id}`, body.note));
      return json(200, { item: next });
    }
    case 'proof.list': {
      const all = await list<Proof>('proofs', 'proof');
      return json(200, { items: a.canRunMarketing ? all : all.filter((p) => p.contributor === c), all: a.canRunMarketing });
    }
    case 'proof.add': {
      if (!own(body.files, 'proofs', c)) return json(400, { error: 'Please upload the screenshots again.' });
      const p: Proof = { id: newId(), contributor: c, name: a.who.name, where: body.where, ...(body.url ? { url: body.url } : {}), text: body.text, ...(body.kit ? { kit: body.kit } : {}), files: body.files, at: now };
      await redis(['SET', `proof:${p.id}`, JSON.stringify(p)], ['ZADD', 'proofs', Date.now(), p.id], ['HINCRBY', `user:${c}`, 'promotions', 1], ...auditCmds(a, 'proof.add', `proof:${p.id}`, body.where));
      return json(201, { item: p });
    }
  }
};
