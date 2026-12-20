import { useEffect, useState } from "react";
import { Moon } from "lucide-react";

const STORAGE_KEY = "quantumfire.theme.v1";
type Theme = "light" | "dark";

function preferredTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* Keep the theme usable when browser storage is unavailable. */ }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === "dark" ? "dark" : "light");

  useEffect(() => {
    const applyPreference = () => {
      const next = preferredTheme();
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) applyPreference();
    };
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    system.addEventListener("change", applyPreference);
    window.addEventListener("storage", onStorage);
    return () => {
      system.removeEventListener("change", applyPreference);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* The current tab still remembers the choice. */ }
  };

  return <button type="button" className="quiet-button theme-toggle" aria-label="Night mode"
    aria-pressed={theme === "dark"} title={theme === "dark" ? "Switch to day mode" : "Switch to night mode"} onClick={toggle}>
    <Moon size={16} aria-hidden="true"/><span>Night</span>
  </button>;
}
