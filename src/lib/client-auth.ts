// Browser-side sign-in shared by every interactive widget. Better Auth (Google only) keeps the
// session in an httpOnly cookie, so API calls need no token: same-origin fetches carry it.
// Sign-in opens a small Google window (Better Auth popup flow) so half-filled forms survive;
// if the browser blocks the popup we fall back to a normal redirect back to this page.
export type Cred = { name: string; picture?: string; contributor?: string };

/** A small hint in localStorage so the header can show "signed in" without asking the server on every page. Never holds the email. */
export const HINT = 'sf_user';
export type Hint = { name: string; picture?: string; desk?: boolean; role?: { key: string; label: string; all: string[]; does: string; color: string }; demo?: boolean };
export function setHint(h: Hint | null) {
  try { if (h) localStorage.setItem(HINT, JSON.stringify({ ...(getHint() ?? {}), ...h })); else localStorage.removeItem(HINT); } catch { /* private mode */ }
  document.dispatchEvent(new CustomEvent('sf:auth', { detail: h }));
}
export function getHint(): Hint | null { try { const r = localStorage.getItem(HINT); return r ? (JSON.parse(r) as Hint) : null; } catch { return null; } }

let session: Promise<Cred | null> | null = null;
/** The signed-in person (name, picture, own contributor id), or null. Cached per page load. */
export function currentUser(): Promise<Cred | null> {
  return (session ??= fetch('/api/auth/get-session', { credentials: 'same-origin', headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const c = j?.user ? { name: j.user.name as string, picture: (j.user.image as string) || undefined, contributor: (j.user.contributor as string) || undefined } : null;
      if (c) { if (!getHint() || getHint()!.name !== c.name) setHint({ name: c.name, picture: c.picture }); } else if (getHint()) setHint(null);
      return c;
    })
    .catch(() => null));
}

export async function signOut(to?: string) {
  await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  setHint(null);
  if (to) location.href = to; else location.reload();
}

const GOOGLE_G = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

const waiters: ((c: Cred) => void)[] = [];
let busy = false;

async function startSignIn(note: HTMLElement) {
  if (busy) return; busy = true; note.textContent = '';
  try {
    const [{ createAuthClient }, { oauthPopupClient }] = await Promise.all([import('better-auth/client'), import('better-auth/client/plugins')]);
    const client = createAuthClient({ plugins: [oauthPopupClient()] });
    const r = await client.signIn.popup({ provider: 'google', callbackURL: location.href });
    if (r.error?.code === 'POPUP_BLOCKED') { await client.signIn.social({ provider: 'google', callbackURL: location.href }); return; }
    if (r.error) { note.textContent = r.error.code === 'POPUP_CLOSED' ? 'Sign-in window was closed. Please try again.' : 'Sign-in did not finish. Please try again.'; return; }
    await finish(note);
  } catch {
    note.textContent = 'Could not reach sign-in. Please check your connection and try again.';
  } finally { busy = false; }
}

async function finish(note: HTMLElement) {
  session = null;
  const c = await currentUser();
  if (!c) { note.textContent = 'Sign-in did not finish. Please try again.'; return; }
  document.querySelectorAll<HTMLElement>('[data-signin]').forEach((x) => { x.innerHTML = ''; delete x.dataset.rendered; });
  waiters.splice(0).forEach((w) => w(c));
}

const authPost = (path: string, body: unknown) => fetch(`/api/auth${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => ({ ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) as { message?: string; code?: string } }));

/** Email sign-in: send a 6-digit code, then check it. No password. */
function wireEmail(box: HTMLElement, note: HTMLElement) {
  const step1 = box.querySelector<HTMLFormElement>('[data-em-ask]')!; const step2 = box.querySelector<HTMLFormElement>('[data-em-code]')!;
  let email = '';
  step1.addEventListener('submit', async (e) => {
    e.preventDefault(); if (busy) return; busy = true; note.textContent = 'Sending your code…';
    email = String(new FormData(step1).get('email') ?? '').trim().toLowerCase();
    const r = await authPost('/email-otp/send-verification-otp', { email, type: 'sign-in' }).catch(() => null);
    busy = false;
    if (!r?.ok) { note.textContent = r?.status === 429 ? 'Too many codes asked for. Please wait a minute and try again.' : 'Could not send the code. Please check the address and try again.'; return; }
    step1.hidden = true; step2.hidden = false; note.textContent = `We sent a 6-digit code to ${email}. It can take a minute to arrive; check spam too.`;
    step2.querySelector<HTMLInputElement>('input[name=otp]')!.focus();
  });
  step2.addEventListener('submit', async (e) => {
    e.preventDefault(); if (busy) return; busy = true; note.textContent = 'Checking…';
    const fd = new FormData(step2);
    const r = await authPost('/sign-in/email-otp', { email, otp: String(fd.get('otp') ?? '').replace(/\D/g, ''), name: String(fd.get('name') ?? '').trim().slice(0, 80) || undefined }).catch(() => null);
    busy = false;
    if (!r?.ok) { note.textContent = r?.j?.code === 'TOO_MANY_ATTEMPTS' ? 'Too many tries. Please ask for a new code.' : 'That code did not work. Please check it, or ask for a new one.'; return; }
    await finish(note);
  });
  box.querySelector('[data-em-again]')!.addEventListener('click', () => { step2.hidden = true; step1.hidden = false; note.textContent = ''; });
}

const BTN = 'display:inline-flex;align-items:center;gap:.6rem;padding:.7rem 1.2rem;border-radius:999px;border:1px solid #747775;background:#fff;color:#1f1f1f;font:inherit;font-weight:600;font-size:1rem;cursor:pointer;min-height:44px';
const FIELD = 'display:block;width:100%;max-width:22rem;margin:.3rem 0 .6rem;padding:.6rem .7rem;font:inherit;font-size:1.05rem;border:1px solid #888;border-radius:8px;min-height:44px';

/** Render the sign-in choices into `el` once (idempotent); resolves once the person has signed in. */
export async function requireSignIn(el: HTMLElement): Promise<Cred> {
  const now = await currentUser(); if (now) return now;
  if (!document.documentElement.dataset.gcid) { el.innerHTML = '<p class="notice">Sign-in is being set up. Meanwhile please WhatsApp or email us.</p>'; throw new Error('no client id'); }
  if (!el.dataset.rendered) {
    el.dataset.rendered = '1';
    el.innerHTML = `<button type="button" class="g-signin" style="${BTN}">${GOOGLE_G}<span>Continue with Google</span></button>
      <details class="em-signin" style="margin-top:.7rem"><summary style="cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center">Or sign in with your email address</summary>
        <p style="margin:.3rem 0;font-size:.95rem">We email you a 6-digit code. No password needed. If you signed in with Google before, use the Google button so your past contributions stay with you.</p>
        <form data-em-ask><label>Email address<input name="email" type="email" required autocomplete="email" inputmode="email" style="${FIELD}"></label><button class="btn primary" style="min-height:44px">Email me a code</button></form>
        <form data-em-code hidden><label>6-digit code<input name="otp" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" style="${FIELD};letter-spacing:.3em;font-size:1.3rem"></label>
          <label>Your name <span style="font-weight:400">(shown with your contributions; first time only)</span><input name="name" autocomplete="name" maxlength="80" style="${FIELD}"></label>
          <button class="btn primary" style="min-height:44px">Sign in</button> <button type="button" class="btn" data-em-again style="min-height:44px">Use a different email</button></form>
      </details>
      <p class="g-signin-note" role="status" aria-live="polite" style="margin:.4rem 0 0;font-size:.95rem"></p>`;
    const note = el.querySelector<HTMLElement>('.g-signin-note')!;
    el.querySelector('.g-signin')!.addEventListener('click', () => startSignIn(note));
    wireEmail(el.querySelector<HTMLElement>('.em-signin')!, note);
  }
  return new Promise((resolve) => waiters.push(resolve));
}

export async function post(path: string, body: unknown) {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, ...j } as { ok: boolean; error?: string; [k: string]: unknown };
}
