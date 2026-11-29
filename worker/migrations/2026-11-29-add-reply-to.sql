-- Add reply support to an existing D1 database.
--
-- Run once from the worker/ directory:
--   npx wrangler d1 execute blog-comments --remote --file=migrations/2026-11-29-add-reply-to.sql
--
-- New databases created from schema.sql already include this column.
ALTER TABLE comments ADD COLUMN reply_to TEXT;
