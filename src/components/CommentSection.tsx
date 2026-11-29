import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import {
  FaCommentDots,
  FaExclamationCircle,
  FaGithub,
  FaPaperPlane,
  FaSignOutAlt,
  FaSpinner,
  FaTrashAlt,
} from 'react-icons/fa';
import GoogleIcon from './GoogleIcon';
import {
  COMMENT_MAX_LENGTH,
  COMMENTS_API,
  COMMENTS_DEMO,
  TURNSTILE_SITE_KEY,
} from '../config/comments';

type TurnstileOptions = {
  sitekey: string;
  theme?: 'light' | 'dark' | 'auto';
  language?: string;
  size?: 'normal' | 'compact' | 'flexible';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
};

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement | string, options: TurnstileOptions) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_ID = 'cloudflare-turnstile-script';
const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let turnstileScriptPromise: Promise<void> | null = null;

/** Load Cloudflare's explicit-render script once, only when a login form appears. */
function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined' || window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement('script');
    const onLoad = () => resolve();
    const onError = () => {
      script.remove();
      turnstileScriptPromise = null;
      reject(new Error('Turnstile 加载失败'));
    };
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!existing) {
      script.id = TURNSTILE_SCRIPT_ID;
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      document.head.append(script);
    }
  });

  return turnstileScriptPromise;
}

type Provider = 'github' | 'google';

interface Author {
  name: string;
  username?: string;
  avatarUrl?: string;
  provider: Provider;
}

interface CommentItem {
  id: string;
  content: string;
  createdAt: string;
  isOwner?: boolean;
  replyTo?: string | null;
  author: Author;
}

type AuthIntent =
  | { type: 'comment' }
  | { type: 'reply'; commentId: string; authorName: string };

interface Me {
  id: string;
  name: string;
  username?: string;
  avatarUrl?: string;
  provider: Provider;
}

interface CommentSectionProps {
  postId: string;
  postTitle?: string;
}

const DEMO_USER: Me = {
  id: 'demo-user',
  name: 'Shane',
  username: 'shane0413',
  provider: 'github',
};

const DEMO_COMMENTS: CommentItem[] = [
  {
    id: 'demo-1',
    content: '新界面很好看，评论功能终于来了！',
    createdAt: '2026-11-28T13:20:00.000Z',
    author: { name: 'Suloulong', username: 'suloulong', provider: 'github' },
  },
  {
    id: 'demo-2',
    content: '从 Google 登录测试一下，头像和昵称都能正常显示。',
    createdAt: '2026-11-28T16:05:00.000Z',
    author: { name: 'Miku', username: 'miku', provider: 'google' },
  },
];

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : '网络请求失败，请稍后重试。';

/**
 * The blog runs on pages.dev while the API runs on workers.dev. Browsers with
 * third-party cookie blocking (Safari, Firefox, Chrome/Edge privacy settings)
 * drop the session cookie on those cross-site requests, so the Worker also
 * hands the signed session token back in the URL fragment and we keep it here.
 */
const SESSION_STORAGE_KEY = 'blog-comments-session';

function readStoredSession(): string | null {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredSession(token: string | null) {
  try {
    if (token) window.localStorage.setItem(SESSION_STORAGE_KEY, token);
    else window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // localStorage can be unavailable (private mode); ignore.
  }
}

/** Read `#comments;session=<token>`, persist the token, and clean the URL. */
function takeSessionFromUrl(): string | null {
  const { hash } = window.location;
  const marker = ';session=';
  const index = hash.indexOf(marker);
  if (index === -1) return null;

  const token = hash.slice(index + marker.length);
  const remaining = hash.slice(0, index);
  const cleanHash = remaining === '#' ? '' : remaining;
  window.history.replaceState(
    {},
    '',
    `${window.location.pathname}${window.location.search}${cleanHash}`,
  );

  if (cleanHash) {
    requestAnimationFrame(() => {
      document.getElementById(cleanHash.replace(/^#/, ''))?.scrollIntoView();
    });
  }

  return token || null;
}

function clearQueryParams(keys: string[]) {
  const url = new URL(window.location.href);
  for (const key of keys) url.searchParams.delete(key);
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  const session = readStoredSession();
  if (session) headers.set('Authorization', `Bearer ${session}`);

  const response = await fetch(`${COMMENTS_API}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `请求失败（${response.status}）`);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function relativeTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const diff = Date.now() - date.getTime();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  return formatDate(value);
}

function ProviderBadge({ provider }: { provider: Provider }) {
  const isGithub = provider === 'github';
  return (
    <span className={`provider-badge ${isGithub ? 'github' : 'google'}`}>
      {isGithub ? <FaGithub aria-hidden="true" /> : <GoogleIcon />}
      {isGithub ? 'GitHub' : 'Google'}
    </span>
  );
}

function Avatar({
  src,
  name,
  provider,
  size = 42,
}: {
  src?: string;
  name: string;
  provider: Provider;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const initial = (name || '?').trim().charAt(0).toUpperCase();
  return (
    <span
      className={`comment-avatar ${provider}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {src && !failed ? (
        <img src={src} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}

export default function CommentSection({ postId, postTitle }: CommentSectionProps) {
  const [me, setMe] = useState<Me | null>(null);
  const [comments, setComments] = useState<CommentItem[]>(COMMENTS_DEMO ? DEMO_COMMENTS : []);
  const [loading, setLoading] = useState(!COMMENTS_DEMO);
  const [loadError, setLoadError] = useState('');
  const [authError, setAuthError] = useState('');
  const [formError, setFormError] = useState('');
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authIntent, setAuthIntent] = useState<AuthIntent>({ type: 'comment' });
  const [replyTo, setReplyTo] = useState<{ id: string; authorName: string } | null>(null);
  const [pendingReplyId, setPendingReplyId] = useState<string | null>(null);
  const [pendingCompose, setPendingCompose] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const turnstileSlot = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetId = useRef<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileStatus, setTurnstileStatus] = useState<
    'idle' | 'loading' | 'ready' | 'error'
  >('idle');

  const turnstileConfigured = !COMMENTS_DEMO && Boolean(TURNSTILE_SITE_KEY);
  const loginReady = COMMENTS_DEMO || (turnstileConfigured && Boolean(turnstileToken));

  useEffect(() => {
    setMounted(true);
    const params = new URLSearchParams(window.location.search);
    const reply = params.get('reply');
    if (reply) setPendingReplyId(reply);
    if (params.get('compose') === '1') setPendingCompose(true);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (authOpen && !dialog.open) dialog.showModal();
    else if (!authOpen && dialog.open) dialog.close();
  }, [authOpen]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErrorParam = params.get('auth_error');
    if (!authErrorParam) return;

    setAuthError(authErrorParam);
    params.delete('auth_error');
    const query = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, []);

  useEffect(() => {
    const token = takeSessionFromUrl();
    if (token) writeStoredSession(token);
  }, []);

  useEffect(() => {
    if (COMMENTS_DEMO) return;

    let cancelled = false;
    setLoading(true);
    setLoadError('');

    Promise.all([
      apiRequest<{ user: Me | null }>('/me'),
      apiRequest<{ comments: CommentItem[] }>(`/comments?post=${encodeURIComponent(postId)}`),
    ])
      .then(([meData, commentData]) => {
        if (cancelled) return;
        // A stored token that the Worker no longer accepts (expired or signed
        // with an old secret) should not linger.
        if (!meData.user) writeStoredSession(null);
        setMe(meData.user);
        setComments(commentData.comments ?? []);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [postId]);

  // After an OAuth round-trip, resume the reply / composer intent that was
  // stored in the redirect URL before the user left for GitHub or Google.
  useEffect(() => {
    if (!me || loading) return;
    if (pendingReplyId) {
      const parent = comments.find((comment) => comment.id === pendingReplyId);
      if (parent) {
        setReplyTo({ id: parent.id, authorName: parent.author.name });
        requestAnimationFrame(() => {
          const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'auto'
            : 'smooth';
          textareaRef.current?.scrollIntoView({ block: 'center', behavior });
          textareaRef.current?.focus();
        });
      }
      setPendingReplyId(null);
      clearQueryParams(['reply']);
      return;
    }
    if (pendingCompose) {
      setPendingCompose(false);
      clearQueryParams(['compose']);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [me, loading, comments, pendingReplyId, pendingCompose]);

  useEffect(() => {
    if (!authOpen || COMMENTS_DEMO || !TURNSTILE_SITE_KEY || me) return;
    const container = turnstileSlot.current;
    if (!container) return;

    let cancelled = false;
    setTurnstileStatus('loading');
    setTurnstileToken('');

    loadTurnstileScript()
      .then(() => {
        if (cancelled) return;
        if (!window.turnstile) {
          setTurnstileStatus('error');
          return;
        }
        turnstileWidgetId.current = window.turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
          language: 'zh-cn',
          size: 'flexible',
          callback: (token) => {
            if (cancelled) return;
            setTurnstileToken(token);
            setTurnstileStatus('ready');
            setAuthError('');
          },
          'expired-callback': () => {
            if (cancelled) return;
            setTurnstileToken('');
            setTurnstileStatus('ready');
          },
          'error-callback': () => {
            if (cancelled) return;
            setTurnstileToken('');
            setTurnstileStatus('error');
          },
        });
        setTurnstileStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setTurnstileToken('');
        setTurnstileStatus('error');
      });

    return () => {
      cancelled = true;
      if (turnstileWidgetId.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetId.current);
        } catch {
          // The widget may already be gone after a hot reload.
        }
      }
      turnstileWidgetId.current = null;
    };
  }, [authOpen, me]);

  const openAuth = (intent: AuthIntent) => {
    setAuthIntent(intent);
    setAuthError('');
    setAuthOpen(true);
  };

  const closeAuth = () => setAuthOpen(false);

  const defaultAuthIntent = (): AuthIntent => {
    if (pendingReplyId) {
      const parent = comments.find((comment) => comment.id === pendingReplyId);
      if (parent) {
        return { type: 'reply', commentId: parent.id, authorName: parent.author.name };
      }
    }
    return { type: 'comment' };
  };

  const startReply = (comment: CommentItem) => {
    if (COMMENTS_DEMO) {
      setMe(DEMO_USER);
      setReplyTo({ id: comment.id, authorName: comment.author.name });
      return;
    }
    if (!me) {
      openAuth({ type: 'reply', commentId: comment.id, authorName: comment.author.name });
      return;
    }
    setFormError('');
    setReplyTo({ id: comment.id, authorName: comment.author.name });
    requestAnimationFrame(() => {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth';
      textareaRef.current?.scrollIntoView({ block: 'center', behavior });
      textareaRef.current?.focus();
    });
  };

  const login = (provider: Provider) => {
    setAuthError('');
    if (COMMENTS_DEMO) {
      setAuthError('评论后端还没连接：请先在 .env 里填写 PUBLIC_COMMENTS_API。');
      return;
    }
    if (!TURNSTILE_SITE_KEY) {
      setAuthError('登录暂未配置人机验证，请联系站长。');
      return;
    }
    if (!turnstileToken) {
      setAuthError('请先完成人机验证。');
      return;
    }

    const redirectUrl = new URL(window.location.href);
    redirectUrl.hash = 'comments';
    redirectUrl.searchParams.delete('auth_error');
    if (authIntent.type === 'reply') {
      redirectUrl.searchParams.set('reply', authIntent.commentId);
      redirectUrl.searchParams.delete('compose');
    } else {
      redirectUrl.searchParams.delete('reply');
      redirectUrl.searchParams.set('compose', '1');
    }

    const params = new URLSearchParams({
      redirect: redirectUrl.toString(),
      turnstile: turnstileToken,
    });
    window.location.href = `${COMMENTS_API}/auth/${provider}?${params.toString()}`;
  };

  const demoLogin = () => {
    setAuthError('');
    setMe(DEMO_USER);
  };

  const logout = async () => {
    if (!COMMENTS_DEMO) {
      try {
        await apiRequest('/auth/logout', { method: 'POST' });
      } catch (error) {
        setAuthError(errorMessage(error));
        return;
      }
    }
    writeStoredSession(null);
    setMe(null);
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || submitting) return;

    const replyTarget = replyTo;
    setFormError('');
    if (COMMENTS_DEMO) {
      const comment: CommentItem = {
        id: `demo-${Date.now()}`,
        content,
        createdAt: new Date().toISOString(),
        isOwner: true,
        replyTo: replyTarget?.id ?? undefined,
        author: { name: DEMO_USER.name, username: DEMO_USER.username, provider: DEMO_USER.provider },
      };
      setComments((current) => [comment, ...current]);
      setDraft('');
      setReplyTo(null);
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<{ comment: CommentItem }>('/comments', {
        method: 'POST',
        body: JSON.stringify({ postSlug: postId, content, replyTo: replyTarget?.id }),
      });
      if (data.comment) setComments((current) => [data.comment, ...current]);
      setDraft('');
      setReplyTo(null);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const removeComment = async (id: string) => {
    if (!window.confirm('确定删除这条评论吗？')) return;
    if (COMMENTS_DEMO) {
      setComments((current) => current.filter((comment) => comment.id !== id));
      return;
    }
    try {
      await apiRequest(`/comments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setComments((current) => current.filter((comment) => comment.id !== id));
    } catch (error) {
      setFormError(errorMessage(error));
    }
  };

  const countLabel = loading ? '…' : String(comments.length);
  const authorsById = new Map(comments.map((comment) => [comment.id, comment.author]));
  const turnstileHint =
    turnstileStatus === 'loading'
      ? '正在加载人机验证…'
      : turnstileStatus === 'error'
        ? '人机验证加载失败，请刷新页面重试。'
        : turnstileToken
          ? '验证通过，可以登录。'
          : '完成验证后即可登录。';

  return (
    <section className="comments" id="comments" aria-labelledby="comments-title">
      <header className="comments-head">
        <div>
          <span className="eyebrow">COMMENTS / コメント</span>
          <h2 id="comments-title">
            评论 <span className="comments-count">{countLabel}</span>
          </h2>
        </div>
        {me && (
          <button className="comments-logout" type="button" onClick={logout}>
            <FaSignOutAlt aria-hidden="true" /> 退出登录
          </button>
        )}
      </header>

      {COMMENTS_DEMO && (
        <p className="comments-notice">
          评论后端尚未连接 · 当前是演示数据。配置 <code>PUBLIC_COMMENTS_API</code> 后会自动切换为真实评论。
        </p>
      )}

      {loadError ? (
        <div className="comments-error-panel">
          <FaExclamationCircle aria-hidden="true" />
          <p>{loadError}</p>
          <button className="text-button" type="button" onClick={() => window.location.reload()}>
            重新加载
          </button>
        </div>
      ) : loading ? (
        <div className="comments-loading">
          <FaSpinner className="spin" aria-hidden="true" /> 正在加载评论…
        </div>
      ) : (
        <>
          {me ? (
            <form className="comment-form" onSubmit={submit}>
              <div className="comment-form-user">
                <Avatar src={me.avatarUrl} name={me.name} provider={me.provider} size={38} />
                <div>
                  <strong>{me.name}</strong>
                  <ProviderBadge provider={me.provider} />
                </div>
              </div>
              {replyTo && (
                <div className="comment-reply-banner">
                  <span>正在回复 <strong>@{replyTo.authorName}</strong></span>
                  <button type="button" onClick={() => setReplyTo(null)}>取消</button>
                </div>
              )}
              <label className="sr-only" htmlFor="comment-body">评论内容</label>
              <textarea
                id="comment-body"
                ref={textareaRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={COMMENT_MAX_LENGTH}
                placeholder={
                  replyTo
                    ? `回复 @${replyTo.authorName}…`
                    : postTitle
                      ? `聊聊《${postTitle}》…`
                      : '写下你的评论…'
                }
                rows={4}
                disabled={submitting}
              />
              <div className="comment-form-foot">
                <span className="comment-count">
                  {draft.length} / {COMMENT_MAX_LENGTH}
                </span>
                <button
                  className="primary-button comment-submit"
                  type="submit"
                  disabled={submitting || draft.trim().length === 0}
                >
                  {submitting ? (
                    <><FaSpinner className="spin" aria-hidden="true" /> 发表中…</>
                  ) : (
                    <><FaPaperPlane aria-hidden="true" /> {replyTo ? '发表回复' : '发表评论'}</>
                  )}
                </button>
              </div>
              {formError && <p className="comment-error">{formError}</p>}
            </form>
          ) : (
            <div className="comments-login">
              <div>
                <h3><FaCommentDots aria-hidden="true" /> 登录后参与讨论</h3>
                <p>
                  未登录也可以查看下面的评论。发表评论或回复前，需要先完成人机验证并选择 GitHub
                  或 Google 登录。
                  {pendingReplyId ? ' 登录后会继续你刚才的回复。' : ''}
                </p>
              </div>
              <div className="comments-login-actions">
                {COMMENTS_DEMO ? (
                  <button className="primary-button" type="button" onClick={demoLogin}>
                    预览登录后的评论框
                  </button>
                ) : turnstileConfigured ? (
                  <button
                    className="primary-button"
                    type="button"
                    onClick={() => openAuth(defaultAuthIntent())}
                  >
                    {pendingReplyId ? '登录后继续回复' : '登录 / 注册'}
                  </button>
                ) : null}
              </div>
              {!COMMENTS_DEMO && !turnstileConfigured && (
                <p className="comment-error">登录暂未配置人机验证，请联系站长。</p>
              )}
              {authError && <p className="comment-error">{authError}</p>}
            </div>
          )}

          {comments.length > 0 ? (
            <div className="comments-list">
              {comments.map((comment) => {
                const replyTarget = comment.replyTo
                  ? authorsById.get(comment.replyTo)
                  : undefined;
                return (
                  <article className="comment-card" key={comment.id}>
                    <Avatar
                      src={comment.author.avatarUrl}
                      name={comment.author.name}
                      provider={comment.author.provider}
                    />
                    <div className="comment-body">
                      <div className="comment-meta">
                        <strong>{comment.author.name}</strong>
                        <ProviderBadge provider={comment.author.provider} />
                        <time dateTime={comment.createdAt} title={formatDate(comment.createdAt)} suppressHydrationWarning>
                          {mounted ? relativeTime(comment.createdAt) : formatDate(comment.createdAt)}
                        </time>
                        <span className="comment-actions">
                          <button
                            className="comment-reply"
                            type="button"
                            onClick={() => startReply(comment)}
                          >
                            回复
                          </button>
                          {comment.isOwner && (
                            <button
                              className="comment-delete"
                              type="button"
                              onClick={() => removeComment(comment.id)}
                              aria-label="删除这条评论"
                            >
                              <FaTrashAlt aria-hidden="true" /> 删除
                            </button>
                          )}
                        </span>
                      </div>
                      {replyTarget && (
                        <p className="comment-reply-label">回复 @{replyTarget.name}</p>
                      )}
                      <p className="comment-content">{comment.content}</p>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="comments-empty">还没有评论，来坐第一个沙发吧。</p>
          )}
        </>
      )}

      <dialog
        className="auth-dialog"
        ref={dialogRef}
        aria-labelledby="auth-dialog-title"
        onClose={() => setAuthOpen(false)}
        onClick={(event) => {
          if (event.target === dialogRef.current) closeAuth();
        }}
      >
        {authOpen && (
          <div className="auth-panel">
            <button
              className="auth-close"
              type="button"
              onClick={closeAuth}
              aria-label="关闭登录窗口"
            >
              ×
            </button>
            <span className="eyebrow">HUMAN CHECK / 登录</span>
            <h3 id="auth-dialog-title">
              {authIntent.type === 'reply'
                ? `登录后回复 @${authIntent.authorName}`
                : '登录后参与讨论'}
            </h3>
            <p>先完成下方人机验证，再选择 GitHub 或 Google 登录。未登录也可以浏览全部评论。</p>

            {turnstileConfigured && (
              <div className="turnstile-field auth-turnstile">
                <span className="turnstile-label">HUMAN CHECK / 人机验证</span>
                <div className="turnstile-widget" ref={turnstileSlot} />
                <p
                  className={`turnstile-hint${turnstileToken ? ' is-ok' : ''}${
                    turnstileStatus === 'error' ? ' is-error' : ''
                  }`}
                  role="status"
                  aria-live="polite"
                >
                  {turnstileHint}
                </p>
              </div>
            )}

            {!COMMENTS_DEMO && !turnstileConfigured && (
              <p className="comment-error">登录暂未配置人机验证，请联系站长。</p>
            )}

            <div className="comments-login-actions auth-actions">
              <button
                className="login-button github"
                type="button"
                onClick={() => login('github')}
                disabled={!loginReady}
              >
                <FaGithub aria-hidden="true" /> GitHub 登录
              </button>
              <button
                className="login-button google"
                type="button"
                onClick={() => login('google')}
                disabled={!loginReady}
              >
                <GoogleIcon /> Google 登录
              </button>
            </div>

            {authError && <p className="comment-error">{authError}</p>}
          </div>
        )}
      </dialog>
    </section>
  );
}
