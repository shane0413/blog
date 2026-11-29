interface Env {
  DB: D1Database;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  SITE_URL: string;
  TURNSTILE_SECRET_KEY: string;
}

type Provider = 'github' | 'google';
type SameSite = 'Lax' | 'None';

interface UserRow {
  id: string;
  provider: Provider;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

interface CommentRow {
  id: string;
  content: string;
  created_at: string;
  user_id: string;
  reply_to: string | null;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  provider: Provider;
}

interface SessionPayload {
  userId: string;
  exp: number;
}

interface OAuthState {
  provider: Provider;
  redirect: string;
  nonce: string;
  exp: number;
}

interface SessionUser {
  id: string;
  name: string;
  username?: string;
  avatarUrl?: string;
  provider: Provider;
}

interface OAuthProfile {
  providerId: string;
  name: string;
  username?: string;
  avatarUrl?: string;
}

const SESSION_COOKIE = 'blog_session';
const STATE_COOKIE = 'blog_oauth_state';
const SESSION_TTL = 60 * 60 * 24 * 30;
const STATE_TTL = 60 * 10;
const MAX_CONTENT_LENGTH = 1000;
const MAX_POST_SLUG_LENGTH = 200;
const MAX_COMMENTS = 200;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function siteUrl(env: Env): string {
  return env.SITE_URL || 'https://shaneblog.pages.dev';
}

function siteOrigin(env: Env): string {
  try {
    return new URL(siteUrl(env)).origin;
  } catch {
    return 'https://shaneblog.pages.dev';
  }
}

function allowedOrigins(env: Env): string[] {
  return [...new Set([siteOrigin(env), 'http://localhost:4321'])];
}

function isAllowedOrigin(origin: string, env: Env): boolean {
  return allowedOrigins(env).includes(origin);
}

function corsHeaders(request: Request, env: Env): Headers {
  const headers = new Headers();
  const origin = request.headers.get('Origin');
  if (origin && isAllowedOrigin(origin, env)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    headers.set('Access-Control-Max-Age', '86400');
    headers.set('Vary', 'Origin');
  }
  return headers;
}

function jsonResponse(
  request: Request,
  env: Env,
  data: unknown,
  status = 200,
  cookies: string[] = [],
): Response {
  const headers = corsHeaders(request, env);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

function errorResponse(request: Request, env: Env, message: string, status = 400): Response {
  return jsonResponse(request, env, { error: message }, status);
}

function redirectResponse(
  request: Request,
  env: Env,
  location: string,
  cookies: string[] = [],
): Response {
  const headers = corsHeaders(request, env);
  headers.set('Location', location);
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 302, headers });
}

function isHttps(request: Request): boolean {
  return new URL(request.url).protocol === 'https:';
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie');
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) cookies[name] = decodeURIComponent(value);
  }
  return cookies;
}

function buildCookie(
  request: Request,
  name: string,
  value: string,
  maxAge: number,
  sameSite: SameSite = 'Lax',
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${maxAge}`,
  ];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

function stateCookie(request: Request, value: string): string {
  return buildCookie(request, STATE_COOKIE, value, STATE_TTL, 'Lax');
}

function clearStateCookie(request: Request): string {
  return buildCookie(request, STATE_COOKIE, '', 0, 'Lax');
}

function sessionCookie(request: Request, value: string): string {
  return buildCookie(request, SESSION_COOKIE, value, SESSION_TTL, isHttps(request) ? 'None' : 'Lax');
}

function clearSessionCookie(request: Request): string {
  return buildCookie(request, SESSION_COOKIE, '', 0, isHttps(request) ? 'None' : 'Lax');
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function hmac(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return new Uint8Array(signature);
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function signToken(
  payload: Record<string, unknown>,
  secret: string,
  ttlSeconds: number,
): Promise<string> {
  const body = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        ...payload,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      }),
    ),
  );
  const signature = base64UrlEncode(await hmac(secret, body));
  return `${body}.${signature}`;
}

async function verifyToken<T>(token: string | undefined, secret: string): Promise<T | null> {
  if (!token) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = base64UrlEncode(await hmac(secret, body));
  if (!timingSafeEqual(signature, expected)) return null;
  try {
    const payload = JSON.parse(decoder.decode(base64UrlDecode(body))) as T & { exp?: number };
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function safeRedirect(raw: string | null, env: Env): string {
  const fallback = new URL('/', siteUrl(env)).toString();
  if (!raw) return fallback;
  try {
    const url = new URL(raw);
    if (isAllowedOrigin(url.origin, env)) return url.toString();
  } catch {
    // Invalid URL: use the site root.
  }
  return fallback;
}

/**
 * Hand the session token to the frontend through the URL fragment.
 * Fragments are never sent to any server and the frontend removes it from the
 * URL immediately, but unlike a cookie it survives cross-origin restrictions.
 */
function withSessionFragment(target: string, token: string): string {
  const url = new URL(target);
  url.hash = `${url.hash};session=${token}`;
  return url.toString();
}

function callbackUrl(request: Request, provider: Provider): string {
  return `${new URL(request.url).origin}/auth/${provider}/callback`;
}

function authConfigError(env: Env, provider: Provider): string | null {
  if (!env.SESSION_SECRET) return 'Worker 还没有配置 SESSION_SECRET。';
  if (!env.TURNSTILE_SECRET_KEY) return 'Worker 还没有配置 TURNSTILE_SECRET_KEY。';
  if (provider === 'github' && (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET)) {
    return 'Worker 还没有配置 GitHub OAuth 变量。';
  }
  if (provider === 'google' && (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)) {
    return 'Worker 还没有配置 Google OAuth 变量。';
  }
  return null;
}

function rowToUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    name: row.display_name || row.username || '匿名用户',
    username: row.username || undefined,
    avatarUrl: row.avatar_url || undefined,
    provider: row.provider,
  };
}

async function getSessionUser(request: Request, env: Env): Promise<SessionUser | null> {
  if (!env.SESSION_SECRET) return null;
  // The blog and the Worker live on different origins (pages.dev vs workers.dev),
  // so browsers with third-party cookie blocking never send the session cookie.
  // The frontend therefore authenticates with a bearer token; the cookie is kept
  // as a fallback for same-site deployments and direct API calls.
  const token = bearerToken(request) ?? parseCookies(request)[SESSION_COOKIE];
  const payload = await verifyToken<SessionPayload>(token, env.SESSION_SECRET);
  if (!payload) return null;
  const row = await env.DB.prepare(
    'SELECT id, provider, username, display_name, avatar_url FROM users WHERE id = ?',
  )
    .bind(payload.userId)
    .first<UserRow>();
  return row ? rowToUser(row) : null;
}

async function fetchGithubProfile(code: string, request: Request, env: Env): Promise<OAuthProfile> {
  const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'blog-comments-worker',
    },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl(request, 'github'),
    }),
  });
  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    error_description?: string;
  };
  if (!tokenData.access_token) {
    throw new Error(tokenData.error_description || 'GitHub 授权失败。');
  }

  const userResponse = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${tokenData.access_token}`,
      'User-Agent': 'blog-comments-worker',
    },
  });
  if (!userResponse.ok) throw new Error('无法读取 GitHub 用户信息。');

  const profile = (await userResponse.json()) as {
    id: number;
    login: string;
    name: string | null;
    avatar_url: string | null;
  };

  return {
    providerId: String(profile.id),
    name: profile.name || profile.login,
    username: profile.login,
    avatarUrl: profile.avatar_url || undefined,
  };
}

async function fetchGoogleProfile(code: string, request: Request, env: Env): Promise<OAuthProfile> {
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(request, 'google'),
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    error_description?: string;
  };
  if (!tokenData.access_token) {
    throw new Error(tokenData.error_description || 'Google 授权失败。');
  }

  const userResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userResponse.ok) throw new Error('无法读取 Google 用户信息。');

  const profile = (await userResponse.json()) as {
    sub: string;
    name?: string;
    email?: string;
    picture?: string;
  };

  return {
    providerId: profile.sub,
    name: profile.name || profile.email || 'Google 用户',
    username: profile.email ? profile.email.split('@')[0] : undefined,
    avatarUrl: profile.picture,
  };
}

async function upsertUser(env: Env, provider: Provider, profile: OAuthProfile): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO users (id, provider, provider_id, username, display_name, avatar_url, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider, provider_id) DO UPDATE SET
       username = excluded.username,
       display_name = excluded.display_name,
       avatar_url = excluded.avatar_url`,
  )
    .bind(
      id,
      provider,
      profile.providerId,
      profile.username ?? null,
      profile.name,
      profile.avatarUrl ?? null,
      now,
    )
    .run();

  const row = await env.DB.prepare(
    'SELECT id FROM users WHERE provider = ? AND provider_id = ?',
  )
    .bind(provider, profile.providerId)
    .first<{ id: string }>();

  if (!row) throw new Error('用户信息保存失败。');
  return row.id;
}

async function handleMe(request: Request, env: Env): Promise<Response> {
  const user = await getSessionUser(request, env);
  return jsonResponse(request, env, { user });
}

/**
 * Verify a Turnstile token once, right before an OAuth login starts.
 * The token is single-use and expires after a few minutes, so it is not
 * stored anywhere; comment requests still rely on the signed session.
 */
async function verifyTurnstile(request: Request, env: Env, token: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY || !token || token.length > 2048) return false;

  const body = new URLSearchParams();
  body.set('secret', env.TURNSTILE_SECRET_KEY);
  body.set('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) body.set('remoteip', ip);

  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

async function startAuth(request: Request, env: Env, provider: Provider): Promise<Response> {
  const configError = authConfigError(env, provider);
  if (configError) return errorResponse(request, env, configError, 500);

  const url = new URL(request.url);
  const redirect = safeRedirect(url.searchParams.get('redirect'), env);

  const turnstileToken = url.searchParams.get('turnstile') ?? '';
  if (!(await verifyTurnstile(request, env, turnstileToken))) {
    return oauthError(request, env, redirect, '人机验证失败，请重新验证后再登录。');
  }

  const state = await signToken(
    { provider, redirect, nonce: crypto.randomUUID() },
    env.SESSION_SECRET,
    STATE_TTL,
  );

  const callback = callbackUrl(request, provider);
  let authUrl: URL;

  if (provider === 'github') {
    authUrl = new URL('https://github.com/login/oauth/authorize');
    authUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', callback);
    authUrl.searchParams.set('scope', 'read:user');
    authUrl.searchParams.set('state', state);
  } else {
    authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', callback);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('access_type', 'online');
    authUrl.searchParams.set('prompt', 'select_account');
  }

  return redirectResponse(request, env, authUrl.toString(), [stateCookie(request, state)]);
}

function oauthError(request: Request, env: Env, redirect: string, message: string): Response {
  const target = new URL(safeRedirect(redirect, env));
  target.searchParams.set('auth_error', message);
  return redirectResponse(request, env, target.toString(), [clearStateCookie(request)]);
}

async function handleCallback(
  request: Request,
  env: Env,
  provider: Provider,
): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const cookieState = parseCookies(request)[STATE_COOKIE];
  const fallback = new URL('/', siteUrl(env)).toString();
  const configError = authConfigError(env, provider);
  if (configError) return oauthError(request, env, fallback, configError);

  if (!code || !stateParam || !cookieState || stateParam !== cookieState) {
    return oauthError(request, env, fallback, '登录校验失败，请重新登录。');
  }

  const state = await verifyToken<OAuthState>(stateParam, env.SESSION_SECRET);
  if (!state || state.provider !== provider) {
    return oauthError(request, env, fallback, '登录状态已过期，请重新登录。');
  }

  const redirect = safeRedirect(state.redirect, env);

  try {
    const profile = provider === 'github'
      ? await fetchGithubProfile(code, request, env)
      : await fetchGoogleProfile(code, request, env);
    const userId = await upsertUser(env, provider, profile);
    const session = await signToken({ userId }, env.SESSION_SECRET, SESSION_TTL);

    return redirectResponse(request, env, withSessionFragment(redirect, session), [
      clearStateCookie(request),
      sessionCookie(request, session),
    ]);
  } catch (error) {
    console.error('OAuth callback failed', error);
    return oauthError(
      request,
      env,
      redirect,
      error instanceof Error ? error.message : '登录失败，请重试。',
    );
  }
}

async function handleLogout(request: Request, env: Env): Promise<Response> {
  const headers = corsHeaders(request, env);
  headers.append('Set-Cookie', clearSessionCookie(request));
  return new Response(null, { status: 204, headers });
}

async function listComments(request: Request, env: Env): Promise<Response> {
  const post = new URL(request.url).searchParams.get('post')?.trim() ?? '';
  if (!post || post.length > MAX_POST_SLUG_LENGTH) {
    return errorResponse(request, env, '缺少有效的文章标识。', 400);
  }

  const session = await getSessionUser(request, env);
  const result = await env.DB.prepare(
    `SELECT c.id, c.content, c.created_at, c.user_id, c.reply_to,
            u.username, u.display_name, u.avatar_url, u.provider
     FROM comments c
     JOIN users u ON u.id = c.user_id
     WHERE c.post_slug = ?
     ORDER BY c.created_at DESC
     LIMIT ?`,
  )
    .bind(post, MAX_COMMENTS)
    .all<CommentRow>();

  const comments = (result.results ?? []).map((row) => ({
    id: row.id,
    content: row.content,
    createdAt: row.created_at,
    isOwner: session?.id === row.user_id,
    replyTo: row.reply_to || undefined,
    author: {
      name: row.display_name || row.username || '匿名用户',
      username: row.username || undefined,
      avatarUrl: row.avatar_url || undefined,
      provider: row.provider,
    },
  }));

  return jsonResponse(request, env, { comments });
}

async function createComment(request: Request, env: Env): Promise<Response> {
  const session = await getSessionUser(request, env);
  if (!session) return errorResponse(request, env, '请先登录后再评论。', 401);

  let body: { postSlug?: unknown; content?: unknown; replyTo?: unknown };
  try {
    body = (await request.json()) as {
      postSlug?: unknown;
      content?: unknown;
      replyTo?: unknown;
    };
  } catch {
    return errorResponse(request, env, '请求格式不正确。', 400);
  }

  if (typeof body.postSlug !== 'string') {
    return errorResponse(request, env, '缺少文章标识。', 400);
  }
  const postSlug = body.postSlug.trim();
  if (!postSlug || postSlug.length > MAX_POST_SLUG_LENGTH) {
    return errorResponse(request, env, '文章标识无效。', 400);
  }

  if (typeof body.content !== 'string') {
    return errorResponse(request, env, '评论内容不能为空。', 400);
  }
  const content = body.content.trim();
  if (!content || content.length > MAX_CONTENT_LENGTH) {
    return errorResponse(request, env, `评论长度需要在 1–${MAX_CONTENT_LENGTH} 字之间。`, 400);
  }

  let replyTo: string | null = null;
  if (body.replyTo !== undefined && body.replyTo !== null && body.replyTo !== '') {
    if (typeof body.replyTo !== 'string') {
      return errorResponse(request, env, '回复目标无效。', 400);
    }
    const candidate = body.replyTo.trim();
    if (!candidate || candidate.length > 200) {
      return errorResponse(request, env, '回复目标无效。', 400);
    }
    const parent = await env.DB.prepare(
      'SELECT id FROM comments WHERE id = ? AND post_slug = ?',
    )
      .bind(candidate, postSlug)
      .first<{ id: string }>();
    if (!parent) {
      return errorResponse(request, env, '回复的评论不存在，或不属于这篇文章。', 400);
    }
    replyTo = candidate;
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO comments (id, post_slug, user_id, content, created_at, reply_to)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, postSlug, session.id, content, createdAt, replyTo)
    .run();

  return jsonResponse(
    request,
    env,
    {
      comment: {
        id,
        content,
        createdAt,
        isOwner: true,
        replyTo: replyTo ?? undefined,
        author: {
          name: session.name,
          username: session.username,
          avatarUrl: session.avatarUrl,
          provider: session.provider,
        },
      },
    },
    201,
  );
}

async function deleteComment(request: Request, env: Env, id: string): Promise<Response> {
  const session = await getSessionUser(request, env);
  if (!session) return errorResponse(request, env, '请先登录。', 401);
  if (!id) return errorResponse(request, env, '评论 ID 无效。', 400);

  const result = await env.DB.prepare(
    'DELETE FROM comments WHERE id = ? AND user_id = ?',
  )
    .bind(id, session.id)
    .run();

  if (!result.meta.changes) {
    return errorResponse(request, env, '评论不存在，或你没有权限删除。', 404);
  }

  const headers = corsHeaders(request, env);
  return new Response(null, { status: 204, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    try {
      if (url.pathname === '/' && request.method === 'GET') {
        return jsonResponse(request, env, { ok: true, service: 'blog-comments' });
      }

      if (url.pathname === '/me' && request.method === 'GET') {
        return handleMe(request, env);
      }

      if (url.pathname === '/auth/logout' && request.method === 'POST') {
        return handleLogout(request, env);
      }

      if (url.pathname === '/auth/github' && request.method === 'GET') {
        return startAuth(request, env, 'github');
      }

      if (url.pathname === '/auth/google' && request.method === 'GET') {
        return startAuth(request, env, 'google');
      }

      const callback = url.pathname.match(/^\/auth\/(github|google)\/callback$/);
      if (callback && request.method === 'GET') {
        return handleCallback(request, env, callback[1] as Provider);
      }

      if (url.pathname === '/comments' && request.method === 'GET') {
        return listComments(request, env);
      }

      if (url.pathname === '/comments' && request.method === 'POST') {
        return createComment(request, env);
      }

      if (url.pathname.startsWith('/comments/') && request.method === 'DELETE') {
        const id = decodeURIComponent(url.pathname.slice('/comments/'.length));
        return deleteComment(request, env, id);
      }

      return errorResponse(request, env, '接口不存在。', 404);
    } catch (error) {
      console.error('Worker request failed', error);
      return errorResponse(request, env, '服务器内部错误，请稍后再试。', 500);
    }
  },
} satisfies ExportedHandler<Env>;
