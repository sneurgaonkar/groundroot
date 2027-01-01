// Light or dark. Light is the standard. The choice stays in this browser, and
// public/theme.js puts it on the page before anything is drawn.
import { useState } from "react";

const KEY = "theme";

export function useDark(): [boolean, (dark: boolean) => void] {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  return [dark, (next) => {
    if (next) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    setDark(next);
    try {
      localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {
      // Some browsers keep nothing in private windows. The page still changes, until it is closed.
    }
  }];
}
