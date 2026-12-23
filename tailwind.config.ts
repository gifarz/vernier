import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: "#05070a",
          900: "#080b10",
          850: "#0c1017",
          800: "#111722",
          700: "#1a2232",
          600: "#243047"
        },
        cobalt: {
          400: "#60a5fa",
          500: "#3b82f6",
          600: "#2563eb",
          700: "#1d4ed8",
          900: "#0f295c"
        },
        surface: {
          950: "#05070a",
          900: "#0c1017",
          850: "#111722",
          800: "#151c2a",
          700: "#1e2636",
          600: "#2b364d"
        }
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "monospace"]
      },
      transitionTimingFunction: {
        vernier: "cubic-bezier(0.22, 1, 0.36, 1)"
      }
    }
  },
  plugins: []
};

export default config;
