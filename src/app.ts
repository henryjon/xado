import { backup, localId, parseBackup } from "./storage.ts";

const dialog = document.querySelector("dialog")!;
const status = document.querySelector<HTMLButtonElement>("#status")!;
const label = document.querySelector("#label")!;
const description = document.querySelector("#description")!;
const record = document.querySelector("#record")!;
const storage = document.querySelector("#storage")!;
const save = document.querySelector<HTMLButtonElement>("#export")!;
const restore = document.querySelector<HTMLButtonElement>("#restore")!;
const file = document.querySelector<HTMLInputElement>("#file")!;
const result = document.querySelector("#result")!;

status.onclick = () => {
  result.textContent = "";
  if (storage.textContent === "Best effort") void requestPersistence();
  dialog.showModal();
};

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

save.onclick = () => {
  const link = document.createElement("a");
  const blob = new Blob([backup(record.textContent!)], { type: "application/json" });
  link.href = URL.createObjectURL(blob);
  link.download = "xado-test-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};

restore.onclick = () => file.click();
file.onchange = async () => {
  const selected = file.files?.[0];
  file.value = "";
  if (!selected) return;
  let id: string;
  try {
    if (selected.size > 1024) throw new Error("Backup too large");
    id = parseBackup(await selected.text());
  } catch {
    result.textContent = "Choose a valid xado test backup (.json).";
    return;
  }
  if (id !== record.textContent && !confirm(`Replace this device’s test ID with ${id}?`)) return;
  try {
    record.textContent = await localId(id);
    result.textContent = "Test ID restored.";
  } catch {
    result.textContent = "Could not save this test ID.";
  }
};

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

async function start() {
  if (!globalThis.isSecureContext || !("serviceWorker" in navigator)) {
    record.textContent = storage.textContent = "Unavailable";
    showError("Open xado in Safari or Chrome using HTTPS or localhost.");
    return;
  }
  void requestPersistence();
  try {
    record.textContent = await localId();
    save.disabled = restore.disabled = false;
  } catch {
    record.textContent = "Unavailable";
    showError("Allow website storage and check the space available on this device.");
    return;
  }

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

void start();
