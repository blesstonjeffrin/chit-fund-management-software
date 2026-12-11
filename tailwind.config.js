/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          DEFAULT: '#14243A',
          900: '#0F1B2C',
          800: '#14243A',
          700: '#1C3352',
          600: '#244A73',
        },
        brand: {
          primary: '#14243A',
          secondary: '#244A73',
          accent: '#3676B8',
        },
        surface: {
          bg: '#F4F6F9',
          card: '#FFFFFF',
          border: '#E2E8F0',
          subtle: '#F8FAFC',
        },
        ink: {
          DEFAULT: '#182230',
          muted: '#758195',
          light: '#94A3B8',
        },
        status: {
          success: '#16865C',
          warning: '#D99A28',
          danger: '#D94B4B',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Inter"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px 0 rgba(20, 36, 58, 0.05), 0 1px 3px 0 rgba(20, 36, 58, 0.04)',
        'card-hover': '0 4px 12px -2px rgba(20, 36, 58, 0.08), 0 2px 4px -1px rgba(20, 36, 58, 0.04)',
      },
    },
  },
  plugins: [],
};
