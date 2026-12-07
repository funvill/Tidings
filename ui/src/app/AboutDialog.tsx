import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, Dialog } from "../controls";
import { appText } from "../text/app";
import { problemReason } from "../text/book";
import { useAboutOpen } from "./appMenu";
import "./AboutDialog.css";

/** About Tidings, from either "…" menu; its notices open in a dialog of their own. */
export function AboutDialog() {
  const open = useAboutOpen((s) => s.open);
  const [showNotices, setShowNotices] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void api
      .appVersion()
      .then((v) => live && setVersion(v))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open]);

  const close = () => {
    setShowNotices(false);
    useAboutOpen.setState({ open: false });
  };

  return (
    <>
      <Dialog
        open={open && !showNotices}
        title={appText.aboutTitle}
        onClose={close}
        actions={
          <Button kind="primary" data-autofocus onClick={close}>
            {appText.aboutOk}
          </Button>
        }
      >
        <div className="td-about">
          <p className="td-about__name">{version === null ? appText.name : appText.aboutVersion(version)}</p>
          <p>{appText.aboutTagline}</p>
          <p>{appText.aboutLicence}</p>
          <div>
            <Button onClick={() => setShowNotices(true)}>{appText.notices}</Button>
          </div>
        </div>
      </Dialog>
      <NoticesDialog open={open && showNotices} onBack={() => setShowNotices(false)} />
    </>
  );
}

/** The third-party notices, as text that can be scrolled and selected. */
function NoticesDialog({ open, onBack }: { open: boolean; onBack: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!open || text !== null) return;
    let live = true;
    api.noticesText().then(
      (t) => live && setText(t),
      (error: unknown) => live && setFailed(problemReason(error)),
    );
    return () => {
      live = false;
    };
  }, [open, text]);

  return (
    <Dialog
      open={open}
      size="xl"
      title={appText.notices}
      onClose={onBack}
      actions={
        <Button kind="primary" data-autofocus onClick={onBack}>
          {appText.noticesBack}
        </Button>
      }
    >
      {text !== null ? (
        <pre className="td-notices__text" role="region" aria-label={appText.noticesText} tabIndex={0}>
          {text}
        </pre>
      ) : (
        <p role="status">{failed === null ? appText.noticesLoading : appText.noticesFailed(failed)}</p>
      )}
    </Dialog>
  );
}
