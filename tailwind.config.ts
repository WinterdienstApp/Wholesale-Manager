import type { Config } from "tailwindcss";
export default {
  content: ["./src/**/*.{ts,tsx}"],
  darkMode: "media",
  theme: { extend: { colors: { cocoa: { 50: "#faf6f2", 100: "#f0e6dc", 600: "#7b4a2a", 800: "#4a2b18", 900: "#2d1a0e" }, gold: "#c9a24a" } } },
} satisfies Config;
