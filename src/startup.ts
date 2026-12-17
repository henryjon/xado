// This entry point has no static imports. A missing export in the app must
// leave diagnostics, offline repair and service worker updates available.
const loading = document.querySelector<HTMLElement>("#loading")!;
const retry = document.querySelector<HTMLElement>("#startup-retry")!;
const panel = document.querySelector<HTMLElement>("#diagnostics")!;
const output = document.querySelector<HTMLElement>("#startup-log")!;
const copy = document.querySelector<HTMLButtonElement>("#copy-log")!;
const release = import.meta.url.match(/\/js-([a-f0-9]{16})\//)?.[1] ?? "local";
const issueKey = "xado-last-startup-issue";
const lines: string[] = [];
let previous = "";
try {
  previous = localStorage.getItem(issueKey) ?? "";
} catch {
  // Diagnostics also work when browser storage is unavailable.
}

// Only report known technical details. Error messages, stacks and URLs may
// contain personal data, so never copy them wholesale into a shareable log.
function errorDetail(error: unknown) {
  if (!(error instanceof Error || error instanceof DOMException)) return "";
  const name = /^[A-Za-z]*Error$/.test(error.name) ? error.name : "Error";
  const binding = error.message.match(/(?:binding name|export named) ['"]([\w$]+)['"]/i)?.[1];
  const file = error.message.match(/\b[\w-]+\.js\b/)?.[0];
  return " · " + name + (binding ? " · missing " + binding : "") + (file ? " · " + file : "");
}

function log(stage: string, issue?: unknown) {
  const line = new Date().toISOString() + "  " + stage + errorDetail(issue);
  lines.push(line);
  if (lines.length > 30) lines.splice(1, 1);
  output.textContent = lines.join("\n") + (previous ? "\n\nPrevious issue\n" + previous : "");
  if (!issue) return;
  console.warn("xado " + release, line);
  try {
    localStorage.setItem(issueKey, release + " · " + line);
  } catch {
    // Keep the current log visible in memory.
  }
}
export type StartupLog = typeof log;

copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(output.textContent ?? "");
    copy.textContent = "Copied";
  } catch {
    copy.textContent = "Select the log above to copy it";
  }
};

async function start() {
  log("xado " + release + (navigator.onLine === false ? " · offline" : " · online"));
  const slow = setTimeout(() => {
    if (loading.hidden) return;
    log("Still starting after 15 seconds", true);
    panel.hidden = retry.hidden = false;
  }, 15000);
  retry.querySelector("button")!.onclick = () => location.reload();
  let repaired = false, importFailed = false;
  void import("./offline.ts").then(({ startOffline }) =>
    startOffline(log, () => {
      repaired = true;
      if (importFailed) location.reload();
    })
  ).catch((error) => {
    log("Offline setup failed", error);
    document.querySelector("#label")!.textContent = "Offline setup incomplete";
  });
  let loaded = false;
  try {
    log("Loading app files");
    const app = await import("./app.ts");
    loaded = true;
    await app.main(log);
  } catch (error) {
    log(loaded ? "App startup failed" : "Could not load app files", error);
    importFailed = !loaded;
    if (importFailed && repaired) return location.reload();
    loading.hidden = false;
    loading.textContent = loaded
      ? "xado could not start. Reload to try again."
      : "Some app files could not load. Reconnect and reload xado. Keep your local data in place.";
    retry.hidden = false;
  } finally {
    clearTimeout(slow);
    panel.hidden = false;
  }
}

void start();
