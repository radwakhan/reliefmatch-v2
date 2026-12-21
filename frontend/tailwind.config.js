/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        cmd: {
          bg: "#0B0F14",
          surface: "#111820",
          elevated: "#161F2A",
          border: "#263341",
          accent: "#00C2A8",
          text: "#E6EDF3",
          muted: "#94A3B8",
          critical: "#FF4D4F",
          warning: "#F59E0B",
          success: "#10B981",
          path: "#38BDF8",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};
