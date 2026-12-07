import { Banner, Button } from "../controls";
import { appText } from "../text/app";
import { restartAndUpdate, updateLater, useUpdate } from "./updates";

/** "Tidings 0.2.0 is ready" under the top bar, once a check has found a newer version. */
export function UpdateBanner() {
  const version = useUpdate((s) => s.version);
  const later = useUpdate((s) => s.later);
  const installing = useUpdate((s) => s.installing);
  if (version === null || later) return null;
  return (
    <Banner
      tone="info"
      icon="download"
      actions={
        <>
          <Button size="sm" onClick={updateLater}>
            {appText.updateLater}
          </Button>
          <Button kind="primary" size="sm" busy={installing} onClick={() => void restartAndUpdate()}>
            {appText.updateRestart}
          </Button>
        </>
      }
    >
      {appText.updateReady(version)}
    </Banner>
  );
}
