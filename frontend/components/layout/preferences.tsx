"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { operationsEnglish } from "../../i18n/operations";
import { financeEnglish } from "../../i18n/finance";
import { workshopEnglish } from "../../i18n/workshop";
import { businessEnglish } from "../../i18n/business";
import { english, errors } from "../../i18n/messages";
import { getSavedTheme, saveTheme, type LoginTheme } from "../../app/services/theme.service";

type Language = "es" | "en";
type PreferenceState = {
  language: Language;
  setLanguage: (value: Language) => void;
  theme: LoginTheme;
  toggleTheme: () => void;
  t: (value: string) => string;
  error: (reason: unknown) => string;
};
const Preferences = createContext<PreferenceState | undefined>(undefined);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState<Language>("es");
  const [theme, updateTheme] = useState<LoginTheme>("light");

  useEffect(() => {
    const saved = getSavedTheme();
    if (saved) updateTheme(saved);
    if (window.localStorage.getItem("auto-card.language") === "en") updateLanguage("en");
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
  }, [language, theme]);

  function setLanguage(value: Language) {
    updateLanguage(value);
    window.localStorage.setItem("auto-card.language", value);
  }
  function toggleTheme() {
    const value = theme === "light" ? "dark" : "light";
    updateTheme(value);
    saveTheme(value);
  }
  function error(reason: unknown) {
    const key = reason instanceof Error ? reason.message : "";
    const translated = Object.hasOwn(errors, key) ? errors[key] : undefined;
    return translated?.[language === "es" ? 0 : 1]
      ?? (language === "es" ? "No se pudo completar la operación. Reintenta." : "The operation could not be completed. Try again.");
  }

  return <Preferences.Provider value={{ language, setLanguage, theme, toggleTheme, error, t: (value) => language === "en" ? english[value] ?? operationsEnglish[value] ?? financeEnglish[value] ?? workshopEnglish[value] ?? businessEnglish[value] ?? value : value }}>
    {children}
  </Preferences.Provider>;
}

export function usePreferences() {
  const preferences = useContext(Preferences);
  if (!preferences) throw new Error("PreferencesProvider is required");
  return preferences;
}
