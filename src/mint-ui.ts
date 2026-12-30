import { button, label, modal, select } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { editCard, setFolderMint } from "./editor.ts";
import { isMint, mintMinutes, mintOwner } from "./parameters.ts";
import type { Mint } from "./parameters.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderLabel, folderName } from "./tree.ts";
import { cardTable, markTitle, node, pair } from "./ui.ts";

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
  const current = (card ?? folder.metadata)?.mint ?? null;
  return pair("Mint", mintText(current), () => {
    const picker = mintPicker(current);
    modal("Edit Mint", [label("Mint", picker.el)], () => {
      const mint = picker.read();
      if (mint === current) return;
      return actions.save(
        index,
        () => card ? editCard(index, card.id, { mint }) : setFolderMint(index, folder.id, mint),
      );
    });
  });
}

// Each row represents one editable value. A shared folder replaces its entire
// subtree, including nested sharing folders, regardless of Rate eligibility.
export function mintPage(root: HTMLElement, index: Index, actions: Actions) {
  const rows: { folder: Folder; card?: Note; title: string; mint: Mint }[] = [];
  for (const current of index.tree.byId.values()) {
    const folder = index.folders.get(current.id);
    if (!folder) continue;
    const owner = mintOwner(index, folder);
    if (owner) {
      if (owner.id === current.id) {
        rows.push({ folder, title: folderName(folder), mint: folder.metadata?.mint ?? null });
      }
      continue;
    }
    for (const card of current.cards) {
      rows.push({ folder, card, title: card.title || "Untitled", mint: card.mint });
    }
  }
  rows.sort((a, b) =>
    (a.mint ?? Infinity) - (b.mint ?? Infinity) ||
    a.title.localeCompare(b.title)
  );
  root.replaceChildren(node("h1", "Mint"));
  if (!rows.length) {
    root.append(node("p", "No cards or shared folders yet."));
    return;
  }
  const { wrap, body } = cardTable("Mint", "mint-table", ["Card or folder", "Folder", "Mint"]);
  for (const { folder, card, title, mint } of rows) {
    const row = node("tr");
    const route = card ? "#card/" + card.id : "#tree/" + folder.id;
    const name = node("button", card ? title : "Folder · " + title, "match");
    name.type = "button";
    const cell = node("td", undefined, "entry-title");
    cell.append(markTitle(name, index, card ?? folder));
    const parent = card ? folder : index.folders.get(folder.parentId!)!;
    row.append(cell, node("td", folderLabel(index, parent)), node("td", mintText(mint)));
    row.onclick = () => actions.go(route);
    body.append(row);
  }
  root.append(wrap);
}
