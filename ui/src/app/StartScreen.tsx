import { useEffect, useState } from "react";
import { api as shellApi, type ExportApi } from "../api";
import { Button, EmptyState, Segmented, type SegmentOption } from "../controls";
import { appText } from "../text/app";
import { exportText } from "../text/export";
import { applyTheme, readThemeSetting, type ThemeSetting } from "./theme";
import { TestBookDialog } from "./TestBookDialog";
import "./StartScreen.css";

const themeOptions: SegmentOption[] = [
  { value: "system", label: appText.themeSystem },
  { value: "dark", label: appText.themeDark },
  { value: "light", label: appText.themeLight },
];

/** What shows before any book exists: the program name, the theme choice, and an empty state. */
export function StartScreen({ api = shellApi }: { api?: ExportApi }) {
  const [theme, setTheme] = useState<ThemeSetting>("system");
  const [testBookOpen, setTestBookOpen] = useState(false);

  useEffect(() => {
    let current = true;
    void readThemeSetting(api).then((saved) => {
      if (current) setTheme(saved);
    });
    return () => {
      current = false;
    };
  }, [api]);

  const choose = (value: string) => {
    const setting = value as ThemeSetting;
    setTheme(setting);
    void applyTheme(setting, api);
  };

  return (
    <div className="td-start">
      <header className="td-start__bar">
        <h1 className="td-start__name">{appText.name}</h1>
        <Segmented label={appText.themeLabel} value={theme} options={themeOptions} onChange={choose} />
      </header>
      <main className="td-start__body">
        <EmptyState
          heading={appText.startHeading}
          action={<Button onClick={() => setTestBookOpen(true)}>{exportText.startButton}</Button>}
        >
          {appText.startHint}
        </EmptyState>
      </main>
      <TestBookDialog open={testBookOpen} api={api} onClose={() => setTestBookOpen(false)} />
    </div>
  );
}
