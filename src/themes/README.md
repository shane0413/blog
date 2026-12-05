# Themes

Each skin lives in its own folder and owns its palette, decorations and assets.

```
src/themes/
├── index.ts              # aggregates metadata used by the picker + header script
├── paper/  meta.ts theme.css grain.svg
├── miku/   meta.ts theme.css miku-chibi-*.webp  (see CREDITS.md)
├── modern/ meta.ts theme.css
└── sakura/ meta.ts theme.css petal.svg
```

A theme is selected with `data-skin="<id>"` on `<html>`; the light/dark mode keeps
using `data-theme="light|dark"`. `paper` is the default palette (`:root`), the other
folders override it under `:root[data-skin="…"]` plus a
`:root[data-skin="…"][data-theme="dark"]` block.

## Adding a skin

1. Create `src/themes/<id>/meta.ts` exporting a `meta` object with `id`, `name`,
   `note`, `swatches` and `metaColors`.
2. Add `src/themes/<id>/theme.css` with the palette tokens and any component
   styling. Put images next to the CSS and reference them with `url('./file.svg')`.
3. Register the metadata in `src/themes/index.ts`.
4. Import the CSS in `src/components/BaseHead.astro` (after `paper/theme.css`).
5. Add the id to the `skins` list in the inline theme bootstrap in `BaseHead.astro`.
6. Add a preview style for `[data-preview="<id>"]` in `src/styles/theme-picker.css`.

Keep the shared layout and structure in `src/styles/global.css`; a skin should only
change tokens, decoration, typography and surface treatments.

## Fonts

Self-hosted in `src/assets/fonts` (woff / ttf, no woff2):

- **Baloo 2** — Fontsource Latin subset only, weights 400–800.
- **ZCOOL KuaiLe** — full Google Fonts TTF, including Chinese punctuation and symbols.

`--font-cartoon` stacks Baloo 2 then ZCOOL KuaiLe, so Latin text gets Baloo and
Chinese gets KuaiLe. Article prose (`.article-content`) uses `--font-cartoon` by
default (`data-article-cartoon="on"`), except on the modern skin where the default
is off; the picker's "正文卡通字体" switch overrides it for every skin.

The modern skin imports **DM Sans Variable** (display) and **Geist Variable** (UI)
from `@fontsource-variable` in `src/styles/fonts.css`. It switches its whole page
stack to `--font-cartoon` when `data-modern-cartoon="on"` — that switch only shows
while the modern skin is selected.
