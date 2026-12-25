import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        cream: "#F7F4EC",
        sand: "#EDE6D8",
        ink: "#16251F",
        forest: {
          50: "#EEF8F3",
          100: "#D4EDE1",
          200: "#A9DAC4",
          300: "#73BFA0",
          400: "#3D9B7B",
          500: "#1E7D60",
          600: "#14674F",
          700: "#0F5C4A",
          800: "#0D4739",
          900: "#0B3A30",
          950: "#06211B",
        },
        amber: {
          50: "#FFF9EC",
          100: "#FFF0CE",
          200: "#FFE09A",
          300: "#F8C65F",
          400: "#EFA935",
          500: "#DF8F1E",
          600: "#BC6D14",
          700: "#955013",
          800: "#7A4016",
          900: "#653617",
        },
        danger: "#BE3B2B",
        success: "#177D57",
        info: "#245C8A",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "Georgia", "serif"],
      },
      boxShadow: {
        soft: "0 12px 40px -20px rgba(16, 45, 36, 0.35)",
        card: "0 1px 2px rgba(16, 45, 36, 0.06), 0 8px 24px -18px rgba(16, 45, 36, 0.35)",
      },
      borderRadius: {
        "4xl": "2rem",
      },
      minHeight: {
        tap: "44px",
      },
      spacing: {
        "safe-top": "env(safe-area-inset-top)",
        "safe-bottom": "env(safe-area-inset-bottom)",
      },
    },
  },
  plugins: [],
};

export default config;
