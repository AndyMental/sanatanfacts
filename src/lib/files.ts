/**
 * Files people attach (images on submissions, proof on appeals). Stored in the private Blob store under
 * `{area}/{contributor}/…` and served only through /api/file, which checks who may see them.
 */
import { z } from 'zod';
import type { FileRef } from './store';

export const USER_AREAS = ['subs', 'appeals'] as const;
export type UserArea = (typeof USER_AREAS)[number];
/** Pictures only for posts; pictures or a PDF for appeal proof. No SVG (it can carry scripts). */
export const USER_TYPES: Record<UserArea, string[]> = {
  subs: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
  appeals: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'],
};
export const USER_MAX_BYTES = 10 * 1024 * 1024;
export const PATH_RE = /^[a-z]+\/[a-z]_[0-9a-z]{4,16}\/[A-Za-z0-9_.-]{1,200}$/;

export const FileRefs = (area: UserArea) => z.array(z.object({
  path: z.string().max(260).refine((p) => PATH_RE.test(p) && p.startsWith(`${area}/`) && !p.includes('..'), 'bad file path'),
  name: z.string().max(200), type: z.string().refine((t) => USER_TYPES[area].includes(t), 'file type not allowed'), size: z.number().int().min(0).max(USER_MAX_BYTES),
})).max(6);

export const ownFiles = (files: FileRef[], area: UserArea, contributor: string) => files.every((f) => f.path.startsWith(`${area}/${contributor}/`));

/** Links people add: http(s) only (never javascript:, data: or other schemes that could run code when clicked). */
export const HttpUrl = z.string().trim().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'Links must start with http:// or https://');
