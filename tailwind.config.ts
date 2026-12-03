import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // GoldVision v2 design tokens (backed by CSS variables in globals.css)
        canvas: 'rgb(var(--gv-bg) / <alpha-value>)',
        panel: 'rgb(var(--gv-panel) / <alpha-value>)',
        raised: 'rgb(var(--gv-raised) / <alpha-value>)',
        line: 'rgb(var(--gv-line) / <alpha-value>)',
        ink: 'rgb(var(--gv-ink) / <alpha-value>)',
        mute: 'rgb(var(--gv-mute) / <alpha-value>)',
        brand: {
          DEFAULT: 'rgb(var(--gv-brand) / <alpha-value>)',
          soft: 'rgb(var(--gv-brand-soft) / <alpha-value>)',
          ink: 'rgb(var(--gv-brand-ink) / <alpha-value>)',
        },
        up: 'rgb(var(--gv-up) / <alpha-value>)',
        down: 'rgb(var(--gv-down) / <alpha-value>)',
        warn: 'rgb(var(--gv-warn) / <alpha-value>)',
        // Legacy palettes kept so untouched screens still render
        navy: {
          50: '#f0f4f8', 100: '#d9e2ec', 200: '#bcccdc', 300: '#9fb3c8', 400: '#829ab1',
          500: '#627d98', 600: '#486581', 700: '#334e68', 800: '#243b53', 900: '#0f172a', 950: '#0a0f1d',
        },
        gold: {
          50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24',
          500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f',
        },
        bullish: { light: '#dcfce7', DEFAULT: '#16a34a', dark: '#15803d' },
        bearish: { light: '#fee2e2', DEFAULT: '#dc2626', dark: '#b91c1c' },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'Inter', 'system-ui', 'sans-serif'],
        display: ['var(--font-sora)', 'Sora', 'var(--font-inter)', 'sans-serif'],
        mono: ['var(--font-mono)', 'JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        xl: '0.875rem',
        '2xl': '1.125rem',
      },
    },
  },
  plugins: [],
};

export default config;
