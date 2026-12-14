// Paint the last known theme while IndexedDB opens. The library is authoritative.
try {
  if (localStorage.getItem("xado-theme") === "dark") {
    document.documentElement.dataset.theme = "dark";
  }
} catch {
  // Storage may be restricted. The app will apply the saved theme after loading.
}
