import { paperTheme } from './paper/meta';
import { mikuTheme } from './miku/meta';
import { modernTheme } from './modern/meta';
import { sakuraTheme } from './sakura/meta';

export const THEMES = [paperTheme, mikuTheme, sakuraTheme, modernTheme] as const;

export type ThemeId = (typeof THEMES)[number]['id'];

export const THEME_IDS = THEMES.map((theme) => theme.id);

export const THEME_META_COLORS: Record<ThemeId, { light: string; dark: string }> = {
  paper: paperTheme.metaColors,
  miku: mikuTheme.metaColors,
  modern: modernTheme.metaColors,
  sakura: sakuraTheme.metaColors,
};
