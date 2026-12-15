// Applies the saved theme before first paint (no flash). Kept external for a strict CSP.
try {
  var t = localStorage.getItem("fd-theme") || "dark";
  if (t === "system") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  document.documentElement.className = t;
} catch (e) {}
