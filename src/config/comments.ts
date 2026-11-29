const env = import.meta.env as Record<string, string | undefined>;

/** The deployed Worker; used when PUBLIC_COMMENTS_API is not set. */
const DEFAULT_COMMENTS_API = 'https://blog-comments.shane0413.workers.dev';

const configured = (env.PUBLIC_COMMENTS_API || '').trim();

/** Set PUBLIC_COMMENTS_API=demo to force the local demo state. */
const api = configured === 'demo' ? '' : configured || DEFAULT_COMMENTS_API;

export const COMMENTS_API = api.replace(/\/+$/, '');
export const COMMENTS_DEMO = COMMENTS_API.length === 0;

export const COMMENT_MAX_LENGTH = 1000;
