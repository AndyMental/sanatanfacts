import type { APIRoute } from 'astro';
import { changelog } from '../../lib/data';
export const GET: APIRoute = () => Response.json({ entries: changelog() });
