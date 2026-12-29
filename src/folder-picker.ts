import type { Index } from "./storage.ts";
import { folderLabel } from "./tree.ts";
import type { FolderNode } from "./tree.ts";
import { markActivity, node } from "./ui.ts";

interface Options {
  label: string;
  selected?: number | string;
  rootLabel?: string;
  extra?: [string, string];
  allowed?: (folder: FolderNode) => boolean;
  open?: boolean;
}

// Expanding a branch never changes the selection. Only selecting a row
// changes the draft, which the containing form commits on Save.
export function folderPicker(index: Index, options: Options) {
  const { root } = index.tree;
  const field = node("details", undefined, "folder-picker");
  const summary = node("summary");
  const path = node("span", undefined, "folder-selection");
  summary.append(node("span", options.label));
  // A picker that adds to a list has no single current selection to display.
  if (options.selected !== undefined) summary.append(path);
  const list = node("ul", undefined, "folder-options");
  list.setAttribute("aria-label", options.label);
  field.append(summary, list);
  const picker = {
    field,
    value: String(options.selected ?? ""),
    onchange: undefined as (() => void) | undefined,
  };

  function selection() {
    if (picker.value === options.extra?.[0]) return options.extra[1];
    if (picker.value === String(root.id) && options.rootLabel) return options.rootLabel;
    const folder = index.folders.get(Number(picker.value));
    return folder ? folderLabel(index, folder) : "Choose folder";
  }

  function choice(id: string, text: string) {
    const row = node("li");
    const line = node("div", undefined, "folder-option");
    const select = node("button", text, "folder-choice");
    markActivity(select, index, index.folders.get(Number(id)));
    select.type = "button";
    select.value = id;
    if (options.selected !== undefined) {
      select.setAttribute("aria-pressed", String(id === picker.value));
    }
    select.onclick = () => {
      picker.value = id;
      path.textContent = selection();
      field.open = false;
      summary.focus();
      picker.onchange?.();
    };
    line.append(select);
    row.append(line);
    return { row, line };
  }

  const children = (folder: FolderNode) =>
    options.allowed ? folder.children.filter(options.allowed) : folder.children;

  function draw() {
    const ancestors = new Set<number>();
    let current = index.tree.byId.get(Number(picker.value));
    while (current?.parent) {
      current = current.parent;
      ancestors.add(current.id);
    }
    function branch(folder: FolderNode) {
      const { row, line } = choice(String(folder.id), folder.name);
      const nested = children(folder);
      if (!nested.length) return row;
      const toggle = node("button", undefined, "folder-expand");
      toggle.type = "button";
      const group = node("ul");
      function expand(open: boolean) {
        group.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", (open ? "Collapse " : "Expand ") + folder.name);
        if (open && !group.children.length) group.append(...nested.map(branch));
      }
      toggle.onclick = () => expand(!!group.hidden);
      expand(ancestors.has(folder.id));
      line.prepend(toggle);
      row.append(group);
      return row;
    }
    list.replaceChildren();
    if (options.rootLabel) list.append(choice(String(root.id), options.rootLabel).row);
    if (options.extra) list.append(choice(...options.extra).row);
    list.append(...children(root).map(branch));
  }

  path.textContent = selection();
  field.ontoggle = () => {
    if (!field.open) return;
    draw();
    const active = list.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (active) list.scrollTop = active.offsetTop - list.clientHeight / 2;
  };
  field.open = !!options.open;
  return picker;
}

export type FolderPicker = ReturnType<typeof folderPicker>;
