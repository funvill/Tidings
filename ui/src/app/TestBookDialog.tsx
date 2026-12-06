import { useRef, useState } from "react";
import type { ExportProblem } from "../api/bindings/ExportProblem";
import { api as shellApi, type ExportApi } from "../api";
import type { ExportProgress } from "../api/bindings/ExportProgress";
import { testBookCover, testBookPages } from "../book/testBook";
import { Banner, Button, Dialog, ProgressBar, showToast } from "../controls";
import { exportProblemSentence, exportText } from "../text/export";
import "./TestBookDialog.css";

/** How many photos the test book uses. */
const PHOTO_COUNT = 24;

type Stage = "idle" | "photos" | "pages" | "cover";

interface TestBookDialogProps {
  open: boolean;
  onClose: () => void;
  /** The shell's commands; tests hand in a fake. */
  api?: ExportApi;
}

/** `name` inside `folder`, using the folder's own kind of separator. */
function inFolder(folder: string, name: string): string {
  const separator = folder.includes("\\") ? "\\" : "/";
  return folder.endsWith(separator) ? `${folder}${name}` : `${folder}${separator}${name}`;
}

function isProblem(error: unknown): error is ExportProblem {
  return typeof error === "object" && error !== null && "kind" in error && "detail" in error;
}

/**
 * Asks for a folder and Blurb's colour profile, then writes the 20-page test
 * book and its cover there, showing how far it has got.
 */
export function TestBookDialog(props: TestBookDialogProps) {
  // Mounted only while open, so each opening starts fresh.
  if (!props.open) return null;
  return <OpenTestBookDialog {...props} />;
}

function OpenTestBookDialog({ onClose, api = shellApi }: TestBookDialogProps) {
  const [folder, setFolder] = useState<string | null>(null);
  const [profile, setProfile] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const cancelled = useRef(false);
  const writing = stage !== "idle";

  const chooseFolder = async () => {
    const picked = await api.pickFolder(exportText.folderDialogTitle);
    if (picked !== null) setFolder(picked);
  };
  const chooseProfile = async () => {
    const picked = await api.pickProfile(exportText.profileDialogTitle);
    if (picked !== null) setProfile(picked);
  };

  const cancel = () => {
    cancelled.current = true;
    void api.exportCancel();
  };

  const writeFiles = async () => {
    if (folder === null || profile === null) return;
    cancelled.current = false;
    setProblem(null);
    setProgress(null);
    let stopListening: () => void = () => {};
    try {
      await api.exportBegin();
      stopListening = await api.onExportProgress(setProgress);
      setStage("photos");
      const photos = await api.makeTestPhotos(PHOTO_COUNT);
      if (cancelled.current) throw { kind: "Cancelled", detail: "{}" } satisfies ExportProblem;
      setStage("pages");
      await api.exportPdf(testBookPages(photos), inFolder(folder, exportText.pagesFile), profile);
      // A cancel between the two files is the page's to remember: the shell
      // forgets it when the next export starts.
      if (cancelled.current) throw { kind: "Cancelled", detail: "{}" } satisfies ExportProblem;
      setProgress(null);
      setStage("cover");
      await api.exportPdf(testBookCover(photos), inFolder(folder, exportText.coverFile), profile);
      if (cancelled.current) throw { kind: "Cancelled", detail: "{}" } satisfies ExportProblem;
      showToast({ kind: "success", message: exportText.wrote(folder) });
      onClose();
    } catch (error) {
      if (isProblem(error) && error.kind === "Cancelled") {
        showToast({ kind: "info", message: exportText.cancelled });
        onClose();
      } else {
        setProblem(isProblem(error) ? exportProblemSentence(error) : String(error));
        setStage("idle");
      }
    } finally {
      stopListening();
    }
  };

  const label =
    stage === "pages" && progress !== null
      ? exportText.writingPage(progress.done, progress.total)
      : stage === "cover"
        ? exportText.writingCover
        : stage === "photos"
          ? exportText.preparing
          : exportText.progressName;
  const known = stage !== "photos" && progress !== null;

  const needs = folder === null || profile === null ? exportText.needsChoices : undefined;

  return (
    <Dialog
      open
      title={exportText.dialogTitle}
      size="wide"
      onClose={writing ? cancel : onClose}
      dirty={writing}
      actions={
        writing ? (
          <Button onClick={cancel}>{exportText.cancel}</Button>
        ) : (
          <>
            <Button onClick={onClose}>{exportText.close}</Button>
            <Button kind="primary" disabledReason={needs} onClick={() => void writeFiles()}>
              {exportText.write}
            </Button>
          </>
        )
      }
    >
      <div className="td-testbook">
        <p>{exportText.intro}</p>
        {problem !== null && <Banner tone="error">{problem}</Banner>}
        <PathRow label={exportText.folderLabel} value={folder} none={exportText.noFolder}>
          <Button disabledReason={writing ? exportText.progressName : undefined} onClick={() => void chooseFolder()}>
            {exportText.chooseFolder}
          </Button>
        </PathRow>
        <PathRow label={exportText.profileLabel} value={profile} none={exportText.noProfile}>
          <Button disabledReason={writing ? exportText.progressName : undefined} onClick={() => void chooseProfile()}>
            {exportText.chooseProfile}
          </Button>
        </PathRow>
        <p className="td-testbook__hint">{exportText.profileHint}</p>
        {writing && (
          <ProgressBar
            label={label}
            value={known ? progress.done : undefined}
            max={known ? progress.total : undefined}
            name={exportText.progressName}
          />
        )}
      </div>
    </Dialog>
  );
}

interface PathRowProps {
  label: string;
  value: string | null;
  none: string;
  children: React.ReactNode;
}

/** A label, the chosen path (or a sentence saying none), and the button that chooses. */
function PathRow({ label, value, none, children }: PathRowProps) {
  return (
    <div className="td-testbook__row">
      <span className="td-testbook__label">{label}</span>
      <span className={value === null ? "td-testbook__none" : "td-testbook__path td-selectable"}>{value ?? none}</span>
      {children}
    </div>
  );
}
