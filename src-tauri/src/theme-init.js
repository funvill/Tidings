// Runs in the window before the page does: gives the root element the
// theme the saved setting asks for, so the first paint is already right.
// The placeholder in the first line below is replaced with the saved setting.
(function () {
  var setting = __SETTING__;
  var theme = setting;
  if (setting === "system") {
    var light =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches;
    theme = light ? "light" : "dark";
  }
  function put() {
    var root = document.documentElement;
    if (!root) return false;
    root.setAttribute("data-theme", theme);
    return true;
  }
  if (!put()) {
    var watch = new MutationObserver(function () {
      if (put()) watch.disconnect();
    });
    watch.observe(document, { childList: true });
  }
})();
