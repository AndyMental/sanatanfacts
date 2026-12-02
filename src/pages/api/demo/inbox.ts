/**
 * Demo inbox: the mail a demo person (demo-*@sanatanfacts.online) received, newest first.
 * For the walkthrough recorder and end-to-end scripts. Callers: the super admin (session), or `x-demo-key`.
 * POST { who: "demo-reviewer" } → { mail: DemoMail[], code: "123456" | null }
 */
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { whoFrom } from '../../../lib/auth';
import { isAdminEmail } from '../../../lib/roles';
import { codeIn, demoKeyOk, demoMail } from '../../../lib/demo';
import { storeReady } from '../../../lib/store';
export const prerender = false;
const Body = z.object({ who: z.string().regex(/^demo-[a-z0-9-]{1,30}$/) });
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

export const POST: APIRoute = async ({ request }) => {
  if (!storeReady()) return json(503, { error: 'Not configured' });
  if (!demoKeyOk(request)) {
    const who = await whoFrom(request);
    if (!who || !isAdminEmail(who.email)) return json(403, { error: 'Super admin or demo key only.' });
  }
  const b = Body.safeParse(await request.json().catch(() => null));
  if (!b.success) return json(400, { error: 'who must be a demo address name, e.g. demo-reviewer' });
  const mail = await demoMail(b.data.who);
  return json(200, { mail, code: codeIn(mail[0]) });
};
