import { bar, button, message, modal, panel, select } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { editCard, setFolderMint } from "./editor.ts";
import { isMint, mintMinutes, mintOwner } from "./parameters.ts";
import type { Mint } from "./parameters.ts";
import type { MintLimit } from "./rules.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderLabel, folderName, itemNotes, itemTitle } from "./tree.ts";
import { cardTable, itemIcon, markTitle, node, pair } from "./ui.ts";

export const mintRateRoute = "#competitions/mint";

export function mintText(value: Mint = 0) {
  return value + " min";
}

export function mintLimitText(limit: MintLimit) {
  return "Mint " + (limit.op === "<=" ? "≤" : "≥") + " " + mintText(limit.minutes);
}

// Saved items commit each step. In a form the same controls change only the draft.
function mintStepper(
  center: HTMLSelectElement | HTMLButtonElement,
  initial: Mint,
  change: (next: Mint, button: HTMLButtonElement) => void | Promise<void>,
  title?: string,
) {
  const controls = node("div", undefined, "mint-controls");
  controls.onclick = (event) => event.stopPropagation();
  let position: number, busy = false;
  function step(direction: -1 | 1) {
    const name = direction === 1 ? "Increase" : "Decrease";
    const control = node("button", direction === 1 ? "+" : "−", "mint-step");
    control.type = "button";
    control.setAttribute("aria-label", name + " Mint" + (title ? " for " + title : ""));
    control.onclick = async () => {
      if (busy || control.disabled) return;
      busy = true;
      try {
        await change(mintMinutes[position + direction], control);
      } catch (error) {
        alert(message(error));
      } finally {
        busy = false;
      }
    };
    return control;
  }
  const less = step(-1), more = step(1);
  controls.append(less, center, more);
  function refresh(value: Mint, inherited = false) {
    position = mintMinutes.indexOf(value);
    less.disabled = inherited || position === 0;
    more.disabled = inherited || position === mintMinutes.length - 1;
    center.disabled = inherited;
  }
  refresh(initial);
  return { controls, refresh, less, more };
}

export function mintSelect(value: Mint | "") {
  const options: [number | string, string][] = mintMinutes.map((v) => [v, mintText(v)]);
  if (value === "") options.unshift(["", "Choose a duration"]);
  const el = select(options, value);
  el.required = true;
  function read() {
    const minutes = Number(el.value);
    if (el.value === "" || !isMint(minutes)) {
      throw new Error("Choose a Mint duration from the list.");
    }
    return minutes;
  }
  return { el, read };
}

export function mintPicker(value: Mint = 0) {
  const { el, read } = mintSelect(value);
  el.name = "mint";
  el.id = "edit-mint";
  const { controls, refresh } = mintStepper(el, value, (next) => set(next));
  function set(minutes: Mint, inherited = false) {
    el.value = String(minutes);
    refresh(minutes, inherited);
  }
  el.onchange = () => refresh(read());
  const field = node("div", undefined, "control");
  const caption = node("label", "Mint");
  caption.htmlFor = el.id;
  field.append(caption, controls);
  return { el, read, set, field };
}

function saveMint(index: Index, actions: Actions, mint: Mint, folder: Folder, card?: Note) {
  return actions.save(
    index,
    () => card ? editCard(index, card.id, { mint }) : setFolderMint(index, folder.id, mint),
    false,
    card ? "Edit card" : "Edit folder",
  );
}

function editMint(index: Index, actions: Actions, folder: Folder, card?: Note) {
  const current = (card ?? folder.metadata)?.mint ?? 0;
  const picker = mintPicker(current);
  modal("Edit Mint", [picker.field], () => {
    const mint = picker.read();
    if (mint === current) return;
    return saveMint(index, actions, mint, folder, card);
  });
}

export function mintDetails(index: Index, actions: Actions, folder: Folder, card?: Note) {
  const owner = mintOwner(index, folder);
  if (owner && (card || owner.id !== folder.id)) {
    const value = node("span", mintText(owner.metadata?.mint) + " · Inherited from ");
    const link = button(
      folderLabel(index, owner),
      () => actions.go("#tree/" + owner.id),
      "edit-label",
    );
    value.append(link);
    return pair("Mint", value);
  }
  const controls = savedMintControls(index, actions, folder, card);
  return pair("Mint", controls, () => editMint(index, actions, folder, card));
}

interface MintEntry {
  folder: Folder;
  card?: Note;
  title: string;
  mint: Mint;
}

// Each row represents one editable value. A shared folder replaces its entire
// subtree, including nested sharing folders, regardless of Rate eligibility.
function mintEntries(index: Index) {
  const rows: MintEntry[] = [];
  for (const current of index.tree.byId.values()) {
    const folder = index.folders.get(current.id);
    if (!folder) continue;
    const owner = mintOwner(index, folder);
    if (owner) {
      if (owner.id === current.id) {
        const title = (folder.metadata && itemTitle(index, folder.metadata)) || folderName(folder);
        rows.push({ folder, title, mint: folder.metadata?.mint ?? 0 });
      }
      continue;
    }
    for (const card of current.cards) {
      rows.push({ folder, card, title: card.title || "Untitled", mint: card.mint });
    }
  }
  return rows;
}

export function pendingMint(index: Index) {
  return mintEntries(index).filter((row) => row.mint === 0);
}

export function mintRateView(root: HTMLElement, actions: Actions) {
  let position = 0;
  return function render(index: Index) {
    // A successful save or sync redraws this view from the latest library.
    const pending = pendingMint(index);
    const heading = node("div", undefined, "rate-heading");
    heading.append(node("h1", "Mint"));
    root.replaceChildren(heading);
    if (!pending.length) {
      root.append(node("p", "All Mint values are set.", "sub"));
      return;
    }
    position %= pending.length;
    const { folder, card, title } = pending[position];
    const note = card ?? folder.metadata;
    const block = panel();
    const path = (card ? "Card · " : "Shared folder · ") + folderLabel(index, folder);
    block.append(
      node("span", path, "sub"),
      markTitle(node("h2", title), index, card ?? folder),
    );
    const maction = note?.fields.Maction?.trim();
    if (maction) block.append(node("p", maction, "rate-maction"));
    const notes = itemNotes(note);
    if (notes) block.append(node("p", notes, "body-text sub"));

    const choices = node("fieldset", undefined, "mint-choices");
    choices.setAttribute("aria-label", "Set Mint duration");
    for (const minutes of mintMinutes) {
      if (minutes === 0) continue;
      choices.append(button(mintText(minutes), async () => {
        if (choices.disabled) return;
        choices.disabled = true;
        try {
          await saveMint(index, actions, minutes, folder, card);
        } finally {
          choices.disabled = false;
        }
      }));
    }
    block.append(choices);
    const progress = bar(node("span", pending.length + " remaining", "sub"));
    if (pending.length > 1) {
      progress.append(button("Skip", () => {
        if (choices.disabled) return;
        position++;
        render(index);
      }));
    }
    heading.append(progress);
    root.append(block);
  };
}

function savedMintControls(
  index: Index,
  actions: Actions,
  folder: Folder,
  card?: Note,
  table?: { root: HTMLElement; title: string },
) {
  const mint = (card ?? folder.metadata)?.mint ?? 0;
  const value = button(mintText(mint), () => editMint(index, actions, folder, card), "mint-value");
  const item = table ? " for " + table.title : "";
  value.setAttribute("aria-label", "Edit Mint" + item + ", " + mintText(mint));
  const { controls, less, more } = mintStepper(value, mint, async (next, control) => {
    // Saving re-sorts the table. Keep consecutive taps on the same item.
    const top = table ? control.getBoundingClientRect().top : 0;
    await saveMint(index, actions, next, folder, card);
    if (!table) return;
    const updated = table.root.querySelector<HTMLButtonElement>("#" + control.id);
    const view = table.root.querySelector(".table-view");
    if (updated && view) {
      view.scrollTop += updated.getBoundingClientRect().top - top;
      updated.focus({ preventScroll: true });
    }
  }, table?.title);
  if (table) {
    const id = card ? "card-" + card.id : "folder-" + folder.id;
    less.id = "mint-decrease-" + id;
    more.id = "mint-increase-" + id;
  }
  return controls;
}

export function mintPage(root: HTMLElement, index: Index, actions: Actions) {
  const scrollTop = root.querySelector(".table-view")?.scrollTop ?? 0;
  const rows = mintEntries(index);
  rows.sort((a, b) =>
    (a.mint || Infinity) - (b.mint || Infinity) ||
    a.title.localeCompare(b.title)
  );
  root.replaceChildren(node("h1", "Mint"));
  if (!rows.length) {
    root.append(node("p", "No cards or shared folders yet."));
    return;
  }
  const { wrap, body } = cardTable("Mint", "mint-table", ["Title", "Folder", "Mint"]);
  for (const entry of rows) {
    const { folder, card, title } = entry;
    const row = node("tr");
    const route = card ? "#card/" + card.id : "#tree/" + folder.id;
    const item = card ?? folder;
    const name = node("button", undefined, "match");
    name.type = "button";
    name.append(itemIcon(index, item), markTitle(node("span", title), index, item));
    const cell = node("td", undefined, "entry-title");
    const parent = card ? folder : index.folders.get(folder.parentId!)!;
    const path = folderLabel(index, parent);
    cell.append(name, node("small", path, "mint-path"));
    const duration = node("td");
    duration.onclick = (event) => event.stopPropagation();
    duration.append(savedMintControls(index, actions, folder, card, { root, title }));
    row.append(cell, node("td", path), duration);
    row.onclick = () => actions.go(route);
    body.append(row);
  }
  root.append(wrap);
  wrap.scrollTop = scrollTop;
}
