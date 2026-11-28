import type { ImageMetadata } from 'astro';

/** The starter theme ships blue/purple gradient placeholders — don't show those. */
export function isPlaceholderImage(src: string | ImageMetadata | undefined): boolean {
  if (!src) return true;
  const path = typeof src === 'string' ? src : src.src;
  return /blog-placeholder-/.test(path);
}
