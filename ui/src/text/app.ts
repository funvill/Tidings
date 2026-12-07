// Text shown by the app shell (src/app).

export const appText = {
  name: "Tidings",
  startHeading: "Make a photo book",
  startHint: "Books you make will be listed here.",
  themeLabel: "Theme",
  themeSystem: "Same as Windows",
  themeDark: "Dark",
  themeLight: "Light",

  // About (docs/releasing.md).
  about: "About Tidings",
  aboutTitle: "About Tidings",
  aboutVersion: (version: string) => `Tidings ${version}`,
  aboutTagline: "A photo book maker, and the companion to Owlbum",
  aboutLicence: "Tidings is free software under the MIT License.",
  aboutOk: "OK",
  notices: "Licences of the software and fonts in Tidings",
  noticesText: "Licence texts",
  noticesLoading: "Reading the licences…",
  noticesFailed: (reason: string) => `Tidings could not read its licences. ${reason}`,
  noticesBack: "Back",

  // The updater.
  checkForUpdates: "Check for updates",
  updateReady: (version: string) => `Tidings ${version} is ready`,
  updateRestart: "Restart and update",
  updateLater: "Later",
  upToDate: (version: string) => `You have the newest version of Tidings (${version}).`,
  updatesOff: "This copy of Tidings can't update itself; it wasn't built as a published release.",
  notPublished: "No published version of Tidings was found.",
  updateCheckFailed: (reason: string) => `Tidings could not check for updates. ${reason}`,
  updateFailed: (reason: string) => `Tidings could not update. ${reason}`,
  updateNotSaved: "Tidings did not update, because the book's last changes could not be saved.",
};
