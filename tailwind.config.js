export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#fbfbf9',
        chrome: '#f4f3ef',
        sunken: '#eae8e2',
        line: { DEFAULT: '#e1dfd8', strong: '#cbc8be' },
        ink: { DEFAULT: '#1f2124', 2: '#55585e', 3: '#74777d' },
        accent: { DEFAULT: '#0e6a78', strong: '#0a5561', tint: '#e0eeef' },
        ok: { DEFAULT: '#2b7549', tint: '#e3eee6' },
        warn: { DEFAULT: '#9c5a00', tint: '#f5ead3' },
        bad: { DEFAULT: '#b3261e', tint: '#f6e2df' },
      },
      fontFamily: {
        sans: ['"Atkinson Hyperlegible Next Variable"', 'system-ui', '"Segoe UI"', 'sans-serif'],
        mono: ['"Atkinson Hyperlegible Mono"', 'ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
      fontSize: {
        xs: ['12px', { lineHeight: '16px' }],
        sm: ['13px', { lineHeight: '20px' }],
        base: ['15px', { lineHeight: '24px' }],
        lg: ['18px', { lineHeight: '24px' }],
      },
      transitionDuration: { DEFAULT: '150ms' },
      transitionTimingFunction: { DEFAULT: 'ease' },
    },
  },
  plugins: [],
};
