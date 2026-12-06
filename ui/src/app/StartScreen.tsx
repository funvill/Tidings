import { useState } from "react";
import { EmptyState, Segmented, type SegmentOption } from "../controls";
import { appText } from "../text/app";
import { applyTheme, readThemeSetting, type ThemeSetting } from "./theme";
import "./StartScreen.css";

const themeOptions: SegmentOption[] = [
  { value: "system", label: appText.themeSystem },
  { value: "dark", label: appText.themeDark },
  { value: "light", label: appText.themeLight },
];

/** What shows before any book exists: the program name, the theme choice, and an empty state. */
export function StartScreen() {
  const [theme, setTheme] = useState<ThemeSetting>(readThemeSetting);

  const choose = (value: string) => {
    const setting = value as ThemeSetting;
    setTheme(setting);
    applyTheme(setting);
  };

  return (
    <div className="td-start">
      <header className="td-start__bar">
        <h1 className="td-start__name">{appText.name}</h1>
        <Segmented label={appText.themeLabel} value={theme} options={themeOptions} onChange={choose} />
      </header>
      <main className="td-start__body">
        <EmptyState heading={appText.startHeading}>{appText.startHint}</EmptyState>
      </main>
    </div>
  );
}
