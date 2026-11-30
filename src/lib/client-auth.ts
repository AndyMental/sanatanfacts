// Browser-side Google sign-in shared by every interactive widget. Lazy-loads GIS only when needed.
export type Cred = { token: string; name: string; picture?: string; exp: number };
const KEY = 'sf_cred';

const decode = (t: string) => JSON.parse(decodeURIComponent(escape(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));

export function currentUser(): Cred | null {
  try { const c = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return c && c.exp * 1000 > Date.now() + 60_000 ? c : null; } catch { return null; }
}
export const signOut = () => { sessionStorage.removeItem(KEY); location.reload(); };

let gsi: Promise<void> | null = null;
const loadGsi = () => (gsi ??= new Promise<void>((res, rej) => {
  const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onload = () => res(); s.onerror = rej; document.head.appendChild(s);
}));

/** Render a Google button into `el`; resolves once the person has signed in. */
export async function requireSignIn(el: HTMLElement): Promise<Cred> {
  const now = currentUser(); if (now) return now;
  const clientId = document.documentElement.dataset.gcid;
  if (!clientId) { el.innerHTML = '<p class="notice">Sign-in is being set up. Meanwhile please WhatsApp or email us.</p>'; throw new Error('no client id'); }
  await loadGsi();
  return new Promise((resolve) => {
    // @ts-ignore
    const g = window.google.accounts.id;
    g.initialize({ client_id: clientId, callback: (r: { credential: string }) => {
      const p = decode(r.credential); const c: Cred = { token: r.credential, name: p.name, picture: p.picture, exp: p.exp };
      sessionStorage.setItem(KEY, JSON.stringify(c)); el.innerHTML = ''; resolve(c);
    } });
    el.innerHTML = '';
    g.renderButton(el, { theme: 'filled_blue', size: 'large', text: 'continue_with', shape: 'pill', width: 280 });
  });
}

export async function post(path: string, body: unknown) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, ...j } as { ok: boolean; error?: string; [k: string]: unknown };
}
