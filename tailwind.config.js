/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Semantic tokens backed by CSS variables (see src/index.css).
        // Overlays flip white→black between themes; ink flips white→near-black.
        canvas:   'rgb(var(--canvas) / <alpha-value>)',
        surface:  'rgb(var(--surface) / <alpha-value>)',
        elevated: 'rgb(var(--surface-elevated) / <alpha-value>)',
        inset:    'rgb(var(--surface-inset) / <alpha-value>)',
        chip:     'rgb(var(--surface-chip) / <alpha-value>)',
        overlay:  'rgb(var(--overlay) / <alpha-value>)',
        ink:      'rgb(var(--ink) / <alpha-value>)',
        accent:   'rgb(var(--accent) / <alpha-value>)',
        muted:    'rgb(var(--muted) / <alpha-value>)',
        success:  'rgb(var(--success) / <alpha-value>)',
        warning:  'rgb(var(--warning) / <alpha-value>)',
        danger:   'rgb(var(--danger-bg) / <alpha-value>)',
        dangerAccent: 'rgb(var(--danger-accent) / <alpha-value>)',
        fallback: 'rgb(var(--icon-fallback) / <alpha-value>)',
        ai:        'rgb(var(--ai-bg) / <alpha-value>)',
        'ai-line': 'rgb(var(--ai-line) / <alpha-value>)',
        'ai-ink':  'rgb(var(--ai-ink) / <alpha-value>)',
        'ai-ink-strong': 'rgb(var(--ai-ink-strong) / <alpha-value>)',
        // Raw var() references for composite values defined per theme.
        cardRaised: 'var(--card-raised)',
        cardRow:    'var(--card-row)',
        cardGhost:  'var(--card-ghost)',
        packRow:    'var(--pack-row-bg)',
      },
      borderRadius: {
        card: '20px',
        xl2: '1rem',
      },
      backdropBlur: {
        sidebar: '40px',
        card: '24px',
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'SF Pro Display',
          'Segoe UI Variable Display',
          'Segoe UI',
          'system-ui',
          'sans-serif',
        ],
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to:   { opacity: '1', transform: 'translateY(0)' },
        },
        'spin-cw': {
          to: { transform: 'rotate(360deg)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.4s ease both',
        'spin-cw': 'spin-cw 1.2s linear infinite',
      },
    },
  },
  plugins: [],
}
