import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { Banner, Button, Dialog, MiddleEllipsis, Segmented, type SegmentOption } from "../controls";
import { hiddenSections, loadPanelLayout, resetPanelLayout, showAllSections, showSection, usePanelLayout } from "../editor/panelLayout";
import { appText } from "../text/app";
import { editorText } from "../text/editor";
import type { ExportProblem } from "../api/bindings/ExportProblem";
import { exportDialogText, exportProblemSentence } from "../text/export";
import { useSettingsOpen } from "./appMenu";
import { applyTheme, useThemeSetting, type ThemeSetting } from "./theme";
import { checkForUpdates } from "./updates";
import "./SettingsDialog.css";

const themeOptions: SegmentOption[] = [
  { value: "system", label: appText.themeSystem },
  { value: "light", label: appText.themeLight },
  { value: "dark", label: appText.themeDark },
];

function isProblem(error: unknown): error is ExportProblem {
  return typeof error === "object" && error !== null && "kind" in error && "detail" in error;
}

/** A titled part of the dialog. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="td-settings__part" aria-labelledby={id}>
      <h3 id={id} className="td-settings__heading">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The program's settings, from the gear button or either "…" menu; each applies at once. */
export function SettingsDialog() {
  const open = useSettingsOpen((s) => s.open);
  if (!open) return null;
  return <OpenSettingsDialog />;
}

function OpenSettingsDialog() {
  const theme = useThemeSetting();
  const layouts = usePanelLayout((s) => s.layouts);
  const hidden = hiddenSections(layouts);
  const [profile, setProfile] = useState<string | null>(null);
  const [profileProblem, setProfileProblem] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[] | null>(null);
  const close = () => useSettingsOpen.setState({ open: false });
  const root = useRef<HTMLDivElement>(null);
  // A button that goes, or turns disabled (and so is drawn again), drops the
  // focus to the page: it comes back into the dialog, so Escape still shuts it.
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) root.current?.focus();
  });

  useEffect(() => {
    let live = true;
    void loadPanelLayout();
    api.settings.get().then(
      (s) => {
        if (!live) return;
        setProfile(s.blurb_profile);
        setRecent(s.recent_books);
      },
      () => live && setRecent([]),
    );
    return () => {
      live = false;
    };
  }, []);

  const chooseProfile = async () => {
    const picked = await api.pickProfile(exportDialogText.profileDialogTitle).catch(() => null);
    if (picked === null) return;
    try {
      await api.settings.setBlurbProfile(picked);
      setProfile(picked);
      setProfileProblem(null);
    } catch (error) {
      setProfileProblem(isProblem(error) ? exportProblemSentence(error) : String(error));
    }
  };

  const forgetRecent = async () => {
    const paths = recent ?? [];
    setRecent([]);
    for (const path of paths) await api.settings.forgetRecent(path).catch(() => {});
    // A book that could not be forgotten is still in the list: show the list as saved.
    const left = await api.settings.get().then(
      (s) => s.recent_books,
      () => paths,
    );
    setRecent(left);
  };

  return (
    <Dialog
      open
      size="wide"
      title={appText.settingsTitle}
      onClose={close}
      actions={
        <Button kind="primary" onClick={close}>
          {appText.settingsDone}
        </Button>
      }
    >
      <div ref={root} className="td-settings" tabIndex={-1}>
        <Part title={appText.themeLabel}>
          <Segmented label={appText.themeLabel} value={theme} options={themeOptions} onChange={(v) => void applyTheme(v as ThemeSetting, api)} />
        </Part>
        <Part title={appText.settingsSidePanel}>
          {hidden.length === 0 ? (
            <p className="td-settings__hint">{appText.noHiddenSections}</p>
          ) : (
            <ul className="td-settings__list" aria-label={appText.hiddenSections}>
              {hidden.map((s) => (
                <li key={`${s.kind}-${s.id}`} className="td-settings__row">
                  <span>{appText.hiddenSection(s.title, editorText.panelNames[s.kind])}</span>
                  <Button size="sm" aria-label={appText.showSection(s.title, editorText.panelNames[s.kind])} onClick={() => showSection(s.kind, s.id)}>
                    {appText.show}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="td-settings__actions">
            <Button size="sm" icon="eye" disabledReason={hidden.length === 0 ? appText.noHiddenSections : undefined} onClick={() => showAllSections()}>
              {appText.showAllSections}
            </Button>
            <Button size="sm" icon="reset" onClick={resetPanelLayout}>
              {appText.resetPanels}
            </Button>
          </div>
        </Part>
        <Part title={appText.settingsPrinting}>
          <p className="td-settings__hint">{appText.blurbProfileHint}</p>
          <div className="td-settings__row">
            <span className="td-settings__path">{profile === null ? exportDialogText.noProfile : <MiddleEllipsis text={profile} />}</span>
            <Button size="sm" icon="folder" onClick={() => void chooseProfile()}>
              {exportDialogText.chooseProfile}
            </Button>
          </div>
          {profileProblem !== null && <Banner tone="error">{profileProblem}</Banner>}
        </Part>
        <Part title={appText.settingsUpdates}>
          <div className="td-settings__actions">
            <Button size="sm" icon="download" onClick={() => void checkForUpdates({ manual: true })}>
              {appText.checkForUpdates}
            </Button>
          </div>
        </Part>
        <Part title={appText.settingsRecent}>
          <p className="td-settings__hint">{recent === null ? "" : appText.recentCount(recent.length)}</p>
          <div className="td-settings__actions">
            <Button size="sm" icon="trash" disabledReason={recent !== null && recent.length === 0 ? appText.noRecent : undefined} onClick={() => void forgetRecent()}>
              {appText.forgetRecent}
            </Button>
          </div>
        </Part>
      </div>
    </Dialog>
  );
}
