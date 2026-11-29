const env = import.meta.env as Record<string, string | undefined>;

/** Cloudflare Worker base URL, e.g. https://blog-comments.example.workers.dev */
export const COMMENTS_API = (env.PUBLIC_COMMENTS_API || '').replace(/\/+$/, '');

/** Until the Worker URL is configured, show clearly-labelled demo data. */
export const COMMENTS_DEMO = COMMENTS_API.length === 0;

export const COMMENT_MAX_LENGTH = 1000;
