# blog-comments Worker

Cloudflare Worker + D1 backend for the blog comment section.

Full setup guide: [`../docs/comments.md`](../docs/comments.md)

Quick start:

```bash
npm install
# .dev.vars is already generated; paste OAuth / session values there
npx wrangler login
npx wrangler d1 create blog-comments
# paste the returned database_id into wrangler.toml
npm run db:local                 # local dev database
npm run dev                      # http://localhost:8787
```

Deploy:

```bash
npm run db:remote                # create tables in production D1
npx wrangler deploy
```

After deploying, set the three encrypted secrets in Cloudflare:

- `GITHUB_CLIENT_SECRET`
- `GOOGLE_CLIENT_SECRET`
- `SESSION_SECRET`

`GITHUB_CLIENT_ID` and `GOOGLE_CLIENT_ID` are plain variables. `SITE_URL` is already in `wrangler.toml`.

Frontend `.env`:

```env
PUBLIC_COMMENTS_API=https://blog-comments.shane0413.workers.dev
```
