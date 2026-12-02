/** Better Auth endpoints: Google sign-in (popup and redirect), callback, session, sign-out. */
import type { APIRoute } from 'astro';
import { auth } from '../../../lib/better-auth';

export const prerender = false;

export const ALL: APIRoute = ({ request }) => auth.handler(request);
