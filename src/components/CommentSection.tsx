import { useEffect, useState, type SubmitEvent } from 'react';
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
import { COMMENT_MAX_LENGTH, COMMENTS_API, COMMENTS_DEMO } from '../config/comments';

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
  author: Author;
}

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

  useEffect(() => {
    setMounted(true);
  }, []);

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

  const login = (provider: Provider) => {
    setAuthError('');
    if (COMMENTS_DEMO) {
      setAuthError('评论后端还没连接：请先在 .env 里填写 PUBLIC_COMMENTS_API。');
      return;
    }
    const redirect = `${window.location.origin}${window.location.pathname}#comments`;
    window.location.href = `${COMMENTS_API}/auth/${provider}?redirect=${encodeURIComponent(redirect)}`;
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

    setFormError('');
    if (COMMENTS_DEMO) {
      const comment: CommentItem = {
        id: `demo-${Date.now()}`,
        content,
        createdAt: new Date().toISOString(),
        isOwner: true,
        author: { name: DEMO_USER.name, username: DEMO_USER.username, provider: DEMO_USER.provider },
      };
      setComments((current) => [comment, ...current]);
      setDraft('');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<{ comment: CommentItem }>('/comments', {
        method: 'POST',
        body: JSON.stringify({ postSlug: postId, content }),
      });
      if (data.comment) setComments((current) => [data.comment, ...current]);
      setDraft('');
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
              <label className="sr-only" htmlFor="comment-body">评论内容</label>
              <textarea
                id="comment-body"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={COMMENT_MAX_LENGTH}
                placeholder={postTitle ? `聊聊《${postTitle}》…` : '写下你的评论…'}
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
                    <><FaPaperPlane aria-hidden="true" /> 发表评论</>
                  )}
                </button>
              </div>
              {formError && <p className="comment-error">{formError}</p>}
            </form>
          ) : (
            <div className="comments-login">
              <div>
                <h3><FaCommentDots aria-hidden="true" /> 登录后参与讨论</h3>
                <p>使用 GitHub 或 Google 登录，头像和昵称会直接来自你的账号，评论旁会显示登录方式。</p>
              </div>
              <div className="comments-login-actions">
                <button className="login-button github" type="button" onClick={() => login('github')}>
                  <FaGithub aria-hidden="true" /> GitHub 登录
                </button>
                <button className="login-button google" type="button" onClick={() => login('google')}>
                  <GoogleIcon /> Google 登录
                </button>
              </div>
              {authError && <p className="comment-error">{authError}</p>}
              {COMMENTS_DEMO && (
                <button className="demo-login" type="button" onClick={demoLogin}>
                  预览登录后的评论框 →
                </button>
              )}
            </div>
          )}

          {comments.length > 0 ? (
            <div className="comments-list">
              {comments.map((comment) => (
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
                    </div>
                    <p className="comment-content">{comment.content}</p>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="comments-empty">还没有评论，来坐第一个沙发吧。</p>
          )}
        </>
      )}
    </section>
  );
}
