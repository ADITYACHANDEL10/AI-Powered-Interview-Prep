/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Studio-instrument palette. Deliberately narrow: the only saturated
        // colours in the product are "live signal" (teal) and "defect" (magenta),
        // so when the interface lights up it always means something.
        console: {
          900: '#0B0F12', // deepest chassis
          800: '#11171B', // panel
          700: '#182027', // raised panel
          600: '#222D35', // hairline / border
          500: '#33424D', // disabled stroke
        },
        signal: {
          DEFAULT: '#35E0C4', // live audio, active state
          dim: '#1B8C7B',
          glow: 'rgba(53, 224, 196, 0.16)',
        },
        defect: {
          DEFAULT: '#FF4D8D', // filler words, missing components, faults
          dim: '#9E2C57',
          glow: 'rgba(255, 77, 141, 0.14)',
        },
        caution: '#F2B33D', // borderline metrics
        chalk: {
          DEFAULT: '#E8EDF0', // primary text
          dim: '#93A3AE', // secondary text
          faint: '#5C6D79', // captions, axis labels
        },
      },
      fontFamily: {
        // Display: condensed grotesque, the lettering on rack-mounted gear.
        display: ['"Archivo Narrow"', '"Arial Narrow"', 'Inter', 'system-ui', 'sans-serif'],
        body: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        // Every number in this product is monospaced with tabular figures so
        // live-updating metrics never jitter their own layout.
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        eyebrow: ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.18em' }],
        readout: ['2.75rem', { lineHeight: '1', letterSpacing: '-0.02em' }],
        gauge: ['1.375rem', { lineHeight: '1.75rem', letterSpacing: '-0.01em' }],
      },
      borderRadius: {
        panel: '4px', // hardware, not marketing site
      },
      boxShadow: {
        panel: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 12px 32px -18px rgba(0,0,0,0.9)',
        live: '0 0 0 1px rgba(53,224,196,0.4), 0 0 28px -6px rgba(53,224,196,0.35)',
      },
      keyframes: {
        'pulse-live': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
        'sweep-in': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'pulse-live': 'pulse-live 1.4s ease-in-out infinite',
        'sweep-in': 'sweep-in 260ms ease-out both',
      },
    },
  },
  plugins: [],
};
