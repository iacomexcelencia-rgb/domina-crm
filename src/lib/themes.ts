/**
 * Single source of truth for the color-theme catalog.
 *
 * The CSS variables themselves live in `src/app/globals.css` under
 * `html[data-theme="..."]` blocks — that file is the one we paste
 * theme tokens into. This module only carries the metadata the UI
 * (settings picker, no-flash boot script) needs.
 *
 * DOMINA is intentionally the only product theme. Light/dark changes
 * luminosity, while navy, electric blue and gold remain fixed.
 */

export const THEME_IDS = ['domina'] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = 'domina';

export const STORAGE_KEY = 'domina-crm.theme';

/**
 * MODE — the light/dark dimension, orthogonal to the accent theme.
 *
 * The CSS variables live in `src/app/globals.css` under
 * `html[data-mode="..."]` blocks (neutral surfaces only). Applied
 * at runtime via `document.documentElement.dataset.mode`. Light is the
 * institutional default; dark remains an optional presentation.
 *
 * Persisted under its own localStorage key so the user can switch modes
 * without changing the official DOMINA palette.
 */
export const MODES = ['light', 'dark'] as const;

export type Mode = (typeof MODES)[number];

export const DEFAULT_MODE: Mode = 'light';

export const MODE_STORAGE_KEY = 'domina-crm.mode';
export const BRAND_MIGRATION_KEY = 'domina-crm.brand-version';
export const BRAND_MIGRATION_VERSION = '2026.07-light-institutional';

/**
 * The refreshed interface is the only product experience. Older profile
 * values are ignored by the application; no account data migration is needed.
 */
export const UI_EXPERIENCES = ['nova'] as const;

export type UiExperience = (typeof UI_EXPERIENCES)[number];

export const DEFAULT_UI_EXPERIENCE: UiExperience = 'nova';

export function isUiExperience(value: unknown): value is UiExperience {
  return (
    typeof value === 'string' &&
    (UI_EXPERIENCES as ReadonlyArray<string>).includes(value)
  );
}

export function isMode(value: unknown): value is Mode {
  return (
    typeof value === 'string' &&
    (MODES as ReadonlyArray<string>).includes(value)
  );
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  tagline: string;
  /**
   * Static swatch color for the picker chip. Hard-coded so the boot
   * script / picker cards don't need a getComputedStyle round trip
   * before the page settles. Must mirror `--primary` of the same
   * theme in globals.css.
   */
  swatch: string;
}

export const THEMES: ReadonlyArray<ThemeMeta> = [
  {
    id: 'domina',
    name: 'DOMINA',
    tagline: 'Azul executivo com detalhe dourado para venda consultiva.',
    swatch: 'oklch(0.57 0.22 260)',
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return (
    typeof value === 'string' &&
    (THEME_IDS as ReadonlyArray<string>).includes(value)
  );
}
