/**
 * Cache-Control for one object key (TD 6 tiles, TD 15.1 app shell).
 * The distribution does not set these headers. Upload uses this function,
 * and the static behaviours use one managed cache policy that honours it (Q52).
 */

/** TD 6: tile objects, 7 days. */
export const TILE_CACHE_CONTROL = 'max-age=604800';

/** TD 15.1: index.html and the service worker. */
export const SHELL_CACHE_CONTROL = 'no-cache';

/** TD 15.1: hashed build assets, one year. The managed policy's maximum is the same. */
export const HASHED_ASSET_CACHE_CONTROL = 'max-age=31536000';

/** Object key to the one Cache-Control value this distribution honours. */
export function cacheControlForKey(key: string): string {
  const normalised = key.replace(/^\/+/, '');
  if (normalised.startsWith('tiles/')) return TILE_CACHE_CONTROL;
  const name = normalised.slice(normalised.lastIndexOf('/') + 1);
  if (name === 'index.html' || name === 'sw.js' || isWorkbox(name)) return SHELL_CACHE_CONTROL;
  return HASHED_ASSET_CACHE_CONTROL;
}

function isWorkbox(name: string): boolean {
  return name.startsWith('workbox-') && name.endsWith('.js');
}
