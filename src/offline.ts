const status = document.querySelector<HTMLButtonElement>("#status")!;
const label = document.querySelector("#label")!;
const description = document.querySelector("#description")!;
const storage = document.querySelector("#storage")!;

async function requestPersistence() {
  storage.textContent = "Best effort";
  try {
    if (await navigator.storage?.persisted?.() || await navigator.storage?.persist?.()) {
      storage.textContent = "Persistent";
    }
  } catch {
    // IndexedDB and Cache Storage can work even without eviction protection.
  }
}

function showError(message: string) {
  status.dataset.state = "error";
  label.textContent = "Offline setup incomplete";
  description.textContent = message;
}

let pendingCheck: MessagePort | undefined;
let deadline: number | undefined;

function checkFiles(worker: ServiceWorker) {
  pendingCheck?.close();
  clearTimeout(deadline);
  const channel = new MessageChannel();
  pendingCheck = channel.port1;
  deadline = setTimeout(() => {
    showError("Could not verify the download. Reopen xado while online.");
  }, 15000);
  channel.port1.onmessage = ({ data }) => {
    clearTimeout(deadline);
    channel.port1.close();
    if (data === true) {
      status.dataset.state = "ready";
      label.textContent = "Ready offline";
      description.textContent = "All app files are saved. You can open xado without a connection.";
    } else {
      showError("Some app files are missing. Reconnect to finish downloading.");
    }
  };
  worker.postMessage("check-files", [channel.port2]);
}

export async function startOffline() {
  if (!globalThis.isSecureContext || !("serviceWorker" in navigator)) {
    storage.textContent = "Unavailable";
    showError("Open xado in Safari or Chrome using HTTPS or localhost.");
    return;
  }
  void requestPersistence();
  const workers = navigator.serviceWorker;
  let controller = workers.controller;
  workers.oncontrollerchange = () => {
    if (controller) {
      // A complete new version has taken over. Load its matching HTML and JS.
      location.reload();
    } else if (workers.controller) {
      controller = workers.controller;
      checkFiles(controller);
    }
  };

  async function refresh() {
    if (controller) {
      checkFiles(controller);
      // An unreachable update server must never block an offline launch.
      workers.getRegistration().then((reg) => reg?.update()).catch(() => {});
      return;
    }
    try {
      clearTimeout(deadline);
      deadline = setTimeout(() => {
        showError("Download not confirmed yet. Check your connection and reopen xado.");
      }, 30000);
      const registration = await workers.register("./sw.js", { updateViaCache: "none" });
      registration.installing?.addEventListener("statechange", (event) => {
        if ((event.target as ServiceWorker).state === "redundant" && !controller) {
          clearTimeout(deadline);
          showError("Download interrupted. Reopen xado while online.");
        }
      });
      if (!controller && registration.active?.state === "activated") {
        // A previously installed worker may not yet control this page.
        location.reload();
      }
    } catch {
      clearTimeout(deadline);
      showError("Open xado online to finish downloading the app.");
    }
  }

  globalThis.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  await refresh();
}
