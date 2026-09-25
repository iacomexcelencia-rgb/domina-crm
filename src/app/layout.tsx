import type { Metadata, Viewport } from 'next';
import { Inter, Manrope } from 'next/font/google';
import Script from 'next/script';
import './globals.css';
import { ThemeProvider } from '@/hooks/use-theme';
import { ThemedToaster } from '@/components/themed-toaster';
import {
  BRAND_MIGRATION_KEY,
  BRAND_MIGRATION_VERSION,
  DEFAULT_MODE,
  DEFAULT_THEME,
  DEFAULT_UI_EXPERIENCE,
  MODE_STORAGE_KEY,
  MODES,
  NOVA_UI_ENABLED,
  STORAGE_KEY,
  THEME_IDS,
  UI_EXPERIENCES,
  UI_EXPERIENCE_STORAGE_KEY,
} from '@/lib/themes';

const inter = Inter({
  variable: '--font-sans',
  subsets: ['latin'],
});

const manrope = Manrope({
  variable: '--font-display',
  subsets: ['latin'],
});

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? 'https://dominacrm.vercel.app';
const SITE_DESCRIPTION =
  'CRM comercial para equipes que vendem, acompanham oportunidades e atendem pelo WhatsApp.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: 'DOMINA CRM',
  title: {
    default: 'DOMINA CRM',
    template: '%s — DOMINA CRM',
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  manifest: '/manifest.webmanifest',
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    url: '/',
    siteName: 'DOMINA CRM',
    title: 'DOMINA CRM',
    description: SITE_DESCRIPTION,
    images: [
      {
        url: '/opengraph-image.png',
        width: 1200,
        height: 630,
        alt: 'DOMINA CRM - Gestao comercial inteligente',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DOMINA CRM',
    description: SITE_DESCRIPTION,
    images: ['/twitter-image.png'],
  },
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: '/icon', type: 'image/png', sizes: '64x64' }],
    apple: [{ url: '/apple-icon.png', type: 'image/png', sizes: '180x180' }],
  },
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F6F8FC' },
    { media: '(prefers-color-scheme: dark)', color: '#071126' },
  ],
  colorScheme: 'dark light',
};

// Inline boot script — runs before React hydrates so the user's
// chosen accent (data-theme) AND mode (data-mode) are on the <html>
// element before first paint. Without this every page load flashes
// the server-rendered defaults for a frame before the React tree
// mounts and applies the picked values.
//
// Kept dependency-free (no imports, no JSX) — must be a string the
// browser can run as a single <script>. Knowledge of valid ids is
// sourced from the THEME_IDS / MODES constants so adding one doesn't
// silently break the boot path.
const THEME_BOOT_SCRIPT = `
(function(){
  var d = document.documentElement;
  try {
    var THEME_KEY = ${JSON.stringify(STORAGE_KEY)};
    var THEME_DEFAULT = ${JSON.stringify(DEFAULT_THEME)};
    var THEMES = ${JSON.stringify(THEME_IDS)};
    var savedTheme = localStorage.getItem(THEME_KEY);
    d.dataset.theme = THEMES.indexOf(savedTheme) !== -1 ? savedTheme : THEME_DEFAULT;

    var MODE_KEY = ${JSON.stringify(MODE_STORAGE_KEY)};
    var MODE_DEFAULT = ${JSON.stringify(DEFAULT_MODE)};
    var MODES = ${JSON.stringify(MODES)};
    var MIGRATION_KEY = ${JSON.stringify(BRAND_MIGRATION_KEY)};
    var MIGRATION_VERSION = ${JSON.stringify(BRAND_MIGRATION_VERSION)};
    if (localStorage.getItem(MIGRATION_KEY) !== MIGRATION_VERSION) {
      localStorage.setItem(MODE_KEY, MODE_DEFAULT);
      localStorage.setItem(THEME_KEY, THEME_DEFAULT);
      localStorage.setItem(MIGRATION_KEY, MIGRATION_VERSION);
    }
    var savedMode = localStorage.getItem(MODE_KEY);
    d.dataset.mode = MODES.indexOf(savedMode) !== -1 ? savedMode : MODE_DEFAULT;

    var UI_KEY = ${JSON.stringify(UI_EXPERIENCE_STORAGE_KEY)};
    var UI_DEFAULT = ${JSON.stringify(DEFAULT_UI_EXPERIENCE)};
    var UI_OPTIONS = ${JSON.stringify(UI_EXPERIENCES)};
    var UI_ENABLED = ${JSON.stringify(NOVA_UI_ENABLED)};
    var savedUi = localStorage.getItem(UI_KEY);
    d.dataset.ui = UI_ENABLED && UI_OPTIONS.indexOf(savedUi) !== -1 ? savedUi : UI_DEFAULT;
  } catch (_e) {
    d.dataset.theme = ${JSON.stringify(DEFAULT_THEME)};
    d.dataset.mode = ${JSON.stringify(DEFAULT_MODE)};
    d.dataset.ui = ${JSON.stringify(DEFAULT_UI_EXPERIENCE)};
  }
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      data-theme={DEFAULT_THEME}
      data-mode={DEFAULT_MODE}
      data-ui={DEFAULT_UI_EXPERIENCE}
      className={`${inter.variable} ${manrope.variable} h-full antialiased`}
      // The `theme-boot` script below rewrites `data-theme` and
      // `data-mode` on <html> from localStorage before React hydrates,
      // so for any non-default choice the client DOM intentionally
      // differs from the server-rendered defaults. suppressHydration-
      // Warning silences the expected mismatch — it only applies to
      // this element's own attributes, so genuine mismatches in
      // children still surface.
      suppressHydrationWarning
    >
      <head>
        <Script
          id="theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
      </head>
      <body className="bg-background text-foreground min-h-full font-sans">
        <ThemeProvider>
          {children}
          <ThemedToaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
