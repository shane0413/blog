const env = import.meta.env as Record<string, string | undefined>;

/** The deployed Worker; used when PUBLIC_COMMENTS_API is not set. */
const DEFAULT_COMMENTS_API = 'https://blog-comments.shane0413.workers.dev';

const configured = (env.PUBLIC_COMMENTS_API || '').trim();

/** Set PUBLIC_COMMENTS_API=demo to force the local demo state. */
const api = configured === 'demo' ? '' : configured || DEFAULT_COMMENTS_API;

export const COMMENTS_API = api.replace(/\/+$/, '');
export const COMMENTS_DEMO = COMMENTS_API.length === 0;

/**
 * Cloudflare Turnstile site key. Site keys are public; the matching secret
 * lives only on the Worker as TURNSTILE_SECRET_KEY. The project default is the
 * real blog widget, so production builds work even without a Pages env var.
 * Set PUBLIC_TURNSTILE_SITE_KEY to override it (for example with test keys).
 */
const DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAGYNICshAFr8z8_6';
export const TURNSTILE_SITE_KEY =
  (env.PUBLIC_TURNSTILE_SITE_KEY || '').trim() || DEFAULT_TURNSTILE_SITE_KEY;

export const COMMENT_MAX_LENGTH = 1000;
