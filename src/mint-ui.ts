import { bar, button, label, modal, panel, select } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { editCard, setFolderMint } from "./editor.ts";
import { isMint, mintMinutes, mintOwner } from "./parameters.ts";
import type { Mint } from "./parameters.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderLabel, folderName, itemNotes, itemTitle } from "./tree.ts";
import { cardTable, itemIcon, markTitle, node, pair } from "./ui.ts";

export const mintRateRoute = "#competitions/mint";

export function mintText(value?: Mint) {
  return value == null ? "Not set" : value + " min";
}

export function mintPicker(value?: Mint) {
  const el = select([
    ["", mintText(null)],
    ...mintMinutes.map((v): [number, string] => [v, mintText(v)]),
  ], value ?? "");
  el.name = "mint";
  function read() {
    const minutes = el.value === "" ? null : Number(el.value);
    if (!isMint(minutes)) throw new Error("Choose a Mint duration from the list.");
    return minutes;
  }
  return { el, read };
}

function saveMint(index: Index, actions: Actions, mint: Mint, folder: Folder, card?: Note) {
  return actions.save(
    index,
    () => card ? editCard(index, card.id, { mint }) : setFolderMint(index, folder.id, mint),
  );
}

function editMint(index: Index, actions: Actions, folder: Folder, card?: Note) {
  const current = (card ?? folder.metadata)?.mint ?? null;
  const picker = mintPicker(current);
  modal("Edit Mint", [label("Mint", picker.el)], () => {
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
  const current = (card ?? folder.metadata)?.mint;
  return pair("Mint", mintText(current), () => editMint(index, actions, folder, card));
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
        rows.push({ folder, title, mint: folder.metadata?.mint ?? null });
      }
      continue;
    }
    for (const card of current.cards) {
      rows.push({ folder, card, title: card.title || "Untitled", mint: card.mint });
    }
  }
  return rows;
}

export function missingMint(index: Index) {
  return mintEntries(index).filter((row) => row.mint === null);
}

export function mintRateView(root: HTMLElement, actions: Actions) {
  let position = 0;
  return function render(index: Index) {
    // A successful save or sync redraws this view from the latest library.
    const pending = missingMint(index);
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

function mintControls(root: HTMLElement, index: Index, actions: Actions, entry: MintEntry) {
  const { folder, card, title, mint } = entry;
  const cell = node("td");
  cell.onclick = (event) => event.stopPropagation();
  const controls = node("div", undefined, "mint-controls");
  const position = mint === null ? -1 : mintMinutes.indexOf(mint);
  function step(direction: -1 | 1) {
    const next = mintMinutes[position + direction];
    const label = direction === 1 ? "Increase" : "Decrease";
    const control = button(direction === 1 ? "+" : "−", async () => {
      // Saving re-sorts the table. Keep consecutive taps on the same item.
      const top = control.getBoundingClientRect().top;
      await saveMint(index, actions, next, folder, card);
      const updated = root.querySelector<HTMLButtonElement>("#" + control.id);
      const table = root.querySelector(".table-view");
      if (updated && table) {
        table.scrollTop += updated.getBoundingClientRect().top - top;
        updated.focus({ preventScroll: true });
      }
    }, "mint-step");
    control.id = "mint-" + label + "-" + (card ? "card-" + card.id : "folder-" + folder.id);
    control.disabled = next === undefined;
    control.setAttribute("aria-label", label + " Mint for " + title);
    return control;
  }
  const value = button(mintText(mint), () => editMint(index, actions, folder, card), "mint-value");
  value.setAttribute("aria-label", "Edit Mint for " + title + ", " + mintText(mint));
  controls.append(step(-1), value, step(1));
  cell.append(controls);
  return cell;
}

export function mintPage(root: HTMLElement, index: Index, actions: Actions) {
  const scrollTop = root.querySelector(".table-view")?.scrollTop ?? 0;
  const rows = mintEntries(index);
  rows.sort((a, b) =>
    (a.mint ?? Infinity) - (b.mint ?? Infinity) ||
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
    row.append(cell, node("td", path), mintControls(root, index, actions, entry));
    row.onclick = () => actions.go(route);
    body.append(row);
  }
  root.append(wrap);
  wrap.scrollTop = scrollTop;
}
