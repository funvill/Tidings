import { useEffect, useMemo, useRef, useState } from "react";
import { api as shellApi, type Api } from "../api";
import type { ExportProblem } from "../api/bindings/ExportProblem";
import type { ExportProgress } from "../api/bindings/ExportProgress";
import type { PrintJob } from "../api/bindings/PrintJob";
import type { Check } from "../book/checks";
import { pageCountProblem, spinePt } from "../book/blurb";
import { exportFileName } from "../book/fileName";
import { visibleLibrary } from "../book/library";
import { pageCount, type Book } from "../book/model";
import { blurbCoverJob, blurbPagesJob, plainJob, type PrintContext } from "../book/printList";
import { flushAutosave, useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Banner, Button, Checkbox, Dialog, ProgressBar, Segmented, showToast } from "../controls";
import { fileName, folderOf, paperLabels, problemReason } from "../text/book";
import {
  BLURB_PROFILE_DOWNLOAD,
  BLURB_UPLOADER,
  exportDialogText as text,
  exportProblemSentence,
} from "../text/export";
import { exportStarted } from "../app/exportRun";
import { checksText } from "../text/checks";
import { useBookFonts } from "./bookFonts";
import { bookChecks, coverageRecord, reviewChecks } from "./checksState";
import { useCoverage } from "./coverage";
import "./ExportDialog.css";

type Kind = "blurb" | "pdf";
type Stage = "idle" | "warnings" | "checking" | "asking" | "writing";

/** The only errors that stop the plain PDF: the rest are Blurb's rules. */
const PDF_STOPS = new Set(["missing-photo", "unsupported-character"]);

/**
 * What stops an export and what it warns about, from the print checks:
 * every error stops Blurb's; only a missing photo or a character the font
 * lacks stops the plain PDF, whose other errors become warnings, and which
 * has no page-count or spine rule, and the cover's checks only when it
 * includes the cover.
 */
export function exportChecks(checks: readonly Check[], kind: "blurb" | "pdf", covers = false): { stops: Check[]; warnings: Check[] } {
  if (kind === "blurb") return { stops: checks.filter((c) => c.level === "error"), warnings: checks.filter((c) => c.level === "warning") };
  const forPdf = checks.filter(
    (c) => (covers || c.spreadIndex !== "cover") && !c.code.startsWith("page-count") && !c.code.startsWith("spine"),
  );
  return {
    stops: forPdf.filter((c) => c.level === "error" && PDF_STOPS.has(c.code)),
    warnings: forPdf.filter((c) => c.level === "warning" || (c.level === "error" && !PDF_STOPS.has(c.code))),
  };
}

interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  /** The shell's commands; tests may hand in their own. */
  api?: Api;
  /** The measure in the book fonts; tests hand one in (null: still loading). */
  measure?: Measure | null;
}

function isProblem(error: unknown): error is ExportProblem {
  return typeof error === "object" && error !== null && "kind" in error && "detail" in error;
}

/** `name` inside `folder`, using the folder's own kind of separator. */
function inFolder(folder: string, name: string): string {
  const separator = folder.includes("\\") ? "\\" : "/";
  return folder.endsWith(separator) ? `${folder}${name}` : `${folder}${separator}${name}`;
}

/** The spine in use: the override, else the table's, else none for a page count Blurb refuses. */
function spineOf(book: Book): number | null {
  if (book.settings.spineOverride !== null) return book.settings.spineOverride;
  const pages = pageCount(book);
  return pageCountProblem(book.settings.paper, pages) === null ? spinePt(book.settings.paper, pages) : null;
}

/**
 * Export: Blurb's pages PDF (with Blurb's colour profile, asked for once and
 * remembered) or the plain sRGB PDF, into a chosen folder, with progress and
 * Cancel. Nothing is written while the print checks find an error that
 * stops it (exportChecks), the fonts are not ready, or (for Blurb) there is
 * no profile; warnings are listed once, with Export anyway and Review.
 */
export function ExportDialog(props: ExportDialogProps) {
  // Mounted only while open, so each opening starts fresh.
  if (!props.open) return null;
  return <OpenExportDialog {...props} />;
}

function OpenExportDialog({ onClose, api = shellApi, measure: given }: ExportDialogProps) {
  const book = useBook((s) => s.book);
  const path = useBook((s) => s.path);
  const library = useBook((s) => s.library);
  const missingIds = useBook((s) => s.missing);
  const fonts = useBookFonts(given);
  const coverage = useCoverage();
  const checks = useMemo(
    () => (book === null ? [] : bookChecks(book, library, missingIds, fonts.measure, coverageRecord(coverage))),
    [book, library, missingIds, fonts.measure, coverage],
  );
  /** The warnings were shown and the person chose Export anyway. */
  const [warned, setWarned] = useState(false);
  const [kind, setKind] = useState<Kind>("blurb");
  const [profile, setProfile] = useState<string | null>(null);
  const [profileProblem, setProfileProblem] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [folder, setFolder] = useState<string | null>(path === null ? null : folderOf(path) || null);
  const [bleed, setBleed] = useState(false);
  const [marks, setMarks] = useState(false);
  const [covers, setCovers] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  /** The files to write, and the first of them already there, while it asks. */
  const [replacing, setReplacing] = useState<{ outs: string[]; there: string } | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const cancelled = useRef(false);
  /** A check or an export is under way. */
  const running = useRef(false);
  /** An export is under way: one per dialog, whatever started it. */
  const writingNow = useRef(false);
  /** False once the dialog has gone, so a check that answers late starts nothing. */
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // On opening: the remembered profile, if its file is still there, and a
  // fresh look at which photos are missing.
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const remembered = (await api.settings.get()).blurb_profile;
        if (remembered !== null) {
          const [there] = await api.filesExist([remembered]);
          if (live && there === true) setProfile(remembered);
        }
      } catch {
        // No remembered profile: the banner asks for one.
      }
      if (live) setChecked(true);
    })();
    const openPath = useBook.getState().path;
    api.photosCheckMissing().then(
      (ids) => {
        const state = useBook.getState();
        if (!live || state.path !== openPath) return;
        const same = ids.length === state.missing.length && ids.every((id) => state.missing.includes(id));
        if (!same) state.setMissing(ids);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [api]);

  if (book === null) return null;
  const writing = stage === "writing";
  // Neither closes while it checks for a file of that name or writes: the
  // check is quick, and Cancel stops a write.
  const closing = writing || stage === "checking";
  const pages = pageCount(book);
  const paper = paperLabels[book.settings.paper];
  // The print checks decide what stops this export and what it warns about.
  const { stops, warnings } = exportChecks(checks, kind, covers);

  const chooseProfile = async () => {
    const picked = await api.pickProfile(text.profileDialogTitle).catch(() => null);
    if (picked === null) return;
    try {
      await api.settings.setBlurbProfile(picked);
      setProfile(picked);
      setProfileProblem(null);
    } catch (error) {
      setProfileProblem(isProblem(error) ? exportProblemSentence(error) : String(error));
    }
  };

  const chooseFolder = async () => {
    const picked = await api.pickFolder(text.folderDialogTitle).catch(() => null);
    if (picked === null) return;
    setFolder(picked);
    // A question about a file in the old folder does not hold for the new one.
    setReplacing(null);
    setStage((s) => (s === "asking" ? "idle" : s));
  };

  const openPage = (url: string) => {
    api.openUrl(url).catch((error: unknown) => {
      showToast({ kind: "error", message: text.couldNotOpen(problemReason(error)) });
    });
  };

  const why = (): string | undefined => {
    if (stops[0] !== undefined) return stops[0].text;
    if (fonts.failed) return text.fontsFailed;
    if (fonts.measure === null) return text.fontsLoading;
    if (kind === "blurb" && profile === null) return text.needsProfile;
    if (folder === null) return text.needsFolder;
    return undefined;
  };
  const blocked = why();

  /**
   * The jobs from the book as it is now, saved first so the PDFs match the
   * file. Blurb's cover comes first: it is one quick page, so a failure or a
   * Cancel is most likely before any file of the pair is written.
   */
  const buildJobs = async (measure: Measure): Promise<PrintJob[] | null> => {
    await flushAutosave();
    const state = useBook.getState();
    if (state.book === null) return null;
    const photos: PrintContext["photos"] = new Map(
      visibleLibrary(state).map((p) => [p.id, { id: p.id, width: p.width, height: p.height }]),
    );
    const ctx: PrintContext = { photos, measure };
    return kind === "blurb"
      ? [blurbCoverJob(state.book, ctx), blurbPagesJob(state.book, ctx)]
      : [plainJob(state.book, ctx, { bleed, marks: bleed && marks, covers })];
  };

  /** The files it writes, in the order of the jobs. */
  const targets = (): string[] => {
    const title = useBook.getState().book?.title ?? book.title;
    const kinds = kind === "blurb" ? (["cover", "pages"] as const) : (["plain"] as const);
    return kinds.map((k) => inFolder(folder ?? "", exportFileName(title, k)));
  };

  /**
   * Asks first when a file of one of those names is there; a failed check
   * counts as there. One run at a time: a second click while it checks does nothing.
   */
  const start = async () => {
    if (blocked !== undefined || folder === null || running.current) return;
    running.current = true;
    setProblem(null);
    setStage("checking");
    const outs = targets();
    // A window close during the check stops it here, before anything is
    // written; one during the write stops the write.
    let stopped = false;
    const finished = exportStarted(() => (stopped = true));
    try {
      const there = await api.filesExist(outs).then(
        (found) => outs.find((_, i) => found[i] === true) ?? false,
        () => null,
      );
      if (!mounted.current || stopped) {
        running.current = false;
        if (mounted.current) setStage("idle");
        return;
      }
      if (there === false) {
        await write(outs);
        return;
      }
      running.current = false;
      afterCheck(outs, there);
    } finally {
      finished();
    }
  };

  /** Says the check failed, or asks before replacing the file that is there. */
  const afterCheck = (outs: string[], there: string | null) => {
    if (there === null) {
      setProblem(text.couldNotCheck(outs.map(fileName).join(", ")));
      setStage("idle");
      return;
    }
    setReplacing({ outs, there });
    setStage("asking");
  };

  /** Writes exactly `outs`, the paths checked (or agreed to be replaced), one job each. */
  const write = async (outs: string[]) => {
    if (writingNow.current || !mounted.current) return;
    const measure = fonts.measure;
    if (measure === null || folder === null) {
      running.current = false;
      setStage("idle");
      return;
    }
    running.current = true;
    writingNow.current = true;
    setReplacing(null);
    setStage("writing");
    setProgress(null);
    cancelled.current = false;
    let stopListening: () => void = () => {};
    // Closing the window cancels this export and waits for it to finish.
    const finished = exportStarted(cancel);
    const blurb = kind === "blurb";
    /** The files written so far, for saying so when the next one stops. */
    const written: string[] = [];
    try {
      await api.exportBegin();
      stopListening = await api.onExportProgress(setProgress);
      const jobs = await buildJobs(measure);
      if (jobs === null) throw { kind: "Other", detail: JSON.stringify({ reason: "no book is open" }) } satisfies ExportProblem;
      for (const [i, job] of jobs.entries()) {
        if (cancelled.current) throw { kind: "Cancelled", detail: "{}" } satisfies ExportProblem;
        await api.exportPdf(job, outs[i]!, blurb ? profile : null);
        written.push(outs[i]!);
      }
      // The pages, for Show in folder.
      const out = outs[outs.length - 1]!;
      const show = {
        label: text.showInFolder,
        onAction: () =>
          void api.showInFolder(out).catch((error: unknown) => {
            showToast({ kind: "error", message: text.couldNotShow(problemReason(error)) });
          }),
      };
      showToast({
        kind: "success",
        message: text.wrote(outs.length, folder),
        action: show,
        more: blurb ? [{ label: text.openUploader, onAction: () => openPage(BLURB_UPLOADER) }] : undefined,
        stays: true,
      });
      onClose();
    } catch (error) {
      // Never one file of the pair written without saying so.
      const done = written.map(fileName).join(", ");
      const notDone = outs.slice(written.length).map(fileName).join(", ");
      if (isProblem(error) && error.kind === "Cancelled") {
        showToast({ kind: "info", message: written.length > 0 ? text.cancelledAfter(done, notDone) : text.cancelled, stays: written.length > 0 });
        onClose();
      } else {
        const sentence = isProblem(error) ? exportProblemSentence(error) : String(error);
        setProblem(written.length > 0 ? text.failedAfter(done, notDone, sentence) : sentence);
        setStage("idle");
      }
    } finally {
      stopListening();
      running.current = false;
      writingNow.current = false;
      finished();
    }
  };

  /** Closes the dialog and opens the Checks panel. */
  const review = () => {
    onClose();
    reviewChecks();
  };

  const cancel = () => {
    cancelled.current = true;
    void api.exportCancel();
  };

  const label = progress !== null ? text.writingPage(progress.done, progress.total) : text.preparing;
  const spine = spineOf(book);
  const busy = writing ? text.progressName : undefined;

  return (
    <Dialog
      open
      title={text.title}
      size="wide"
      // Escape and the x close it, except while it checks or writes.
      onClose={closing ? () => {} : onClose}
      dirty={writing}
      actions={
        writing ? (
          <Button onClick={cancel}>{text.cancel}</Button>
        ) : (
          <>
            <Button disabledReason={closing ? text.progressName : undefined} onClick={onClose}>
              {text.close}
            </Button>
            <Button
              kind="primary"
              disabledReason={
                blocked ??
                (stage === "asking"
                  ? text.replaceAsk(fileName(replacing?.there ?? ""))
                  : stage === "checking"
                    ? text.progressName
                    : undefined)
              }
              onClick={() => {
                if (blocked !== undefined) return;
                // The warnings are listed once; after Export anyway the export just runs.
                if (warnings.length > 0 && !warned) {
                  setStage("warnings");
                  return;
                }
                void start();
              }}
            >
              {kind === "blurb" ? text.exportBlurb : text.exportPdf}
            </Button>
          </>
        )
      }
    >
      <div className="td-export">
        <Segmented
          label={text.kindLabel}
          value={kind}
          options={[
            { value: "blurb", label: text.blurb, disabled: writing },
            { value: "pdf", label: text.pdf, disabled: writing },
          ]}
          onChange={(value) => {
            setKind(value === "pdf" ? "pdf" : "blurb");
            setStage("idle");
            setReplacing(null);
          }}
        />
        {stops[0] !== undefined && (
          <Banner tone="error" actions={<Button size="sm" onClick={review}>{checksText.review}</Button>}>
            <span>{stops[0].text}</span>
            {stops.length > 1 && <> <span>{checksText.moreErrors(stops.length - 1)}</span></>}
          </Banner>
        )}
        {stage === "warnings" && stops.length === 0 && (
          <>
            <Banner
              tone="warn"
              actions={
                <>
                  <Button
                    size="sm"
                    onClick={() => {
                      setWarned(true);
                      setStage("idle");
                      void start();
                    }}
                  >
                    {checksText.exportAnyway}
                  </Button>
                  <Button size="sm" onClick={review}>
                    {checksText.review}
                  </Button>
                </>
              }
            >
              {checksText.warningsHeading(warnings.length)}
            </Banner>
            <ul className="td-export__warnings">
              {warnings.map((w, i) => (
                <li key={`${w.code}-${w.itemId ?? ""}-${i}`}>{w.text}</li>
              ))}
            </ul>
          </>
        )}
        {fonts.failed && <Banner tone="error">{text.fontsFailed}</Banner>}
        {problem !== null && <Banner tone="error">{problem}</Banner>}
        {kind === "blurb" ? (
          <>
            <p>{text.blurbIntro}</p>
            <p className="td-export__facts">{text.facts(pages, paper, spine)}</p>
            {checked && profile === null && (
              <Banner
                tone="warn"
                actions={
                  <Button size="sm" onClick={() => openPage(BLURB_PROFILE_DOWNLOAD)}>
                    {text.openDownload}
                  </Button>
                }
              >
                {text.profileNeeded}
              </Banner>
            )}
            {profileProblem !== null && <Banner tone="error">{profileProblem}</Banner>}
            <PathRow label={text.profileLabel} value={profile} none={text.noProfile}>
              <Button disabledReason={busy} onClick={() => void chooseProfile()}>
                {text.chooseProfile}
              </Button>
            </PathRow>
          </>
        ) : (
          <>
            <p>{text.pdfIntro}</p>
            <div className="td-export__options">
              <Checkbox
                label={text.bleed}
                description={text.bleedHint}
                checked={bleed}
                disabled={writing}
                onChange={(on) => {
                  setBleed(on);
                  if (!on) setMarks(false);
                }}
              />
              <Checkbox
                label={text.marks}
                description={bleed ? undefined : text.marksNeedBleed}
                checked={bleed && marks}
                disabled={writing || !bleed}
                onChange={setMarks}
              />
              <Checkbox label={text.covers} description={text.coversHint} checked={covers} disabled={writing} onChange={setCovers} />
            </div>
          </>
        )}
        <PathRow label={text.folderLabel} value={folder} none={text.noFolder}>
          <Button disabledReason={busy} onClick={() => void chooseFolder()}>
            {text.chooseFolder}
          </Button>
        </PathRow>
        {stage === "asking" && replacing !== null && (
          <Banner
            tone="warn"
            actions={
              <>
                <Button size="sm" onClick={() => void write(replacing.outs)}>
                  {text.replace}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    running.current = false;
                    setReplacing(null);
                    setStage("idle");
                  }}
                >
                  {text.keep}
                </Button>
              </>
            }
          >
            {text.replaceAsk(fileName(replacing.there))}
          </Banner>
        )}
        {writing && (
          <ProgressBar
            label={label}
            value={progress?.done}
            max={progress?.total}
            name={text.progressName}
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
    <div className="td-export__row">
      <span className="td-export__label">{label}</span>
      <span className={value === null ? "td-export__none" : "td-export__path td-selectable"}>{value ?? none}</span>
      {children}
    </div>
  );
}
