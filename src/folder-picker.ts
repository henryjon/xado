import { indexLibrary } from "./storage.ts";
import type { Folder, Index } from "./storage.ts";
import { addFolder } from "./editor.ts";
import { folderKeySeparator, folderLabel } from "./tree.ts";
import type { FolderNode } from "./tree.ts";
import { markActivity, node } from "./ui.ts";
import { button, input, label, message } from "./actions.ts";

interface Options {
  label: string;
  selected?: number | string;
  defaultFolder?: string;
  rootLabel?: string;
  extra?: [string, string];
  allowed?: (folder: FolderNode) => boolean;
  open?: boolean;
  create?: boolean;
}

// The enclosing form owns the transaction. Creating a folder immediately
// updates inheritance previews, without saving anything until the form saves.
export function folderPicker(index: Index, options: Options) {
  let draft = index;
  let selected = options.selected;
  if (selected === undefined && options.defaultFolder) {
    const name = options.defaultFolder;
    const root = index.tree.root;
    const existing = root.children.find((child) => child.name.toLowerCase() === name.toLowerCase());
    selected = existing?.id ?? stage(index.folders.get(root.id)!, name);
  }
  function stage(parent: Folder, name: string) {
    draft = addFolder(draft, parent, name);
    return draft.data.folders.at(-1)!.id;
  }
  const field = node("details", undefined, "folder-picker");
  const summary = node("summary");
  const path = node("span", undefined, "folder-selection");
  summary.append(node("span", options.label));
  // A picker that adds to a list has no single current selection to display.
  if (selected !== undefined) summary.append(path);
  const list = node("ul", undefined, "folder-options");
  list.setAttribute("aria-label", options.label);
  const editor = node("div", undefined, "folder-create");
  editor.hidden = true;
  field.append(summary, editor, list);
  const picker = {
    field,
    value: String(selected ?? ""),
    onchange: undefined as (() => void) | undefined,
    get index() {
      return draft;
    },
    commit,
  };

  // Keep only the new folders still referenced by the chosen destination
  // or a requirement's editable list of paths, including their parents.
  function commit(paths?: string[]) {
    if (!editor.hidden) {
      field.open = true;
      throw new Error("Finish creating the folder or cancel it first.");
    }
    if (draft === index) return index;
    const destination = draft.folders.get(Number(picker.value));
    const keep = paths ?? (destination ? [destination.name] : []);
    const folders = draft.data.folders.filter((f) =>
      index.folders.has(f.id) ||
      keep.some((path) => path === f.name || path.startsWith(f.name + folderKeySeparator))
    );
    if (folders.length === index.folders.size) return index;
    return folders.length === draft.folders.size ? draft : indexLibrary({ ...draft.data, folders });
  }

  function selection() {
    if (picker.value === options.extra?.[0]) return options.extra[1];
    if (picker.value === String(draft.tree.root.id) && options.rootLabel) return options.rootLabel;
    const folder = draft.folders.get(Number(picker.value));
    return folder ? folderLabel(draft, folder) : "Choose folder";
  }

  function choose(id: string) {
    picker.value = id;
    path.textContent = selection();
    field.open = false;
    summary.focus();
    picker.onchange?.();
  }

  function create(parent: Folder, caption: string) {
    const name = input();
    const status = node("p", "", "notice");
    status.setAttribute("role", "alert");
    function close() {
      editor.replaceChildren();
      editor.hidden = true;
      list.hidden = false;
    }
    function add() {
      let id: number;
      try {
        id = stage(parent, name.value);
      } catch (error) {
        status.textContent = message(error);
        name.focus();
        return;
      }
      close();
      choose(String(id));
    }
    function cancel() {
      close();
      summary.focus();
    }
    name.onkeydown = (e) => {
      if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
      e.preventDefault();
      if (e.key === "Enter") add();
      else cancel();
    };
    editor.replaceChildren(
      label(caption, name),
      node("small", "Saved with this form.", "sub"),
      status,
      button("Create folder", add, "action primary"),
      button("Cancel", cancel),
    );
    list.hidden = true;
    editor.hidden = false;
    name.focus();
  }

  function choice(id: string, text: string) {
    const row = node("li");
    const line = node("div", undefined, "folder-option");
    const select = node("button", text, "folder-choice");
    const folder = draft.folders.get(Number(id));
    markActivity(select, draft, folder);
    select.type = "button";
    select.value = id;
    if (selected !== undefined) {
      select.setAttribute("aria-pressed", String(id === picker.value));
    }
    select.onclick = () => choose(id);
    line.append(select);
    if (folder && options.create !== false) {
      const top = folder.id === draft.tree.root.id;
      const caption = top
        ? "New folder at top level"
        : "New folder in " + folderLabel(draft, folder);
      const add = button(
        top ? "+ New folder" : "+",
        () => create(folder, caption),
        top ? "folder-add folder-top" : "folder-add",
      );
      add.title = caption;
      add.setAttribute("aria-label", caption);
      line.append(add);
    }
    row.append(line);
    return { row, line };
  }

  const children = (folder: FolderNode) =>
    options.allowed ? folder.children.filter(options.allowed) : folder.children;

  function draw() {
    const { root } = draft.tree;
    const ancestors = new Set<number>();
    let current = draft.tree.byId.get(Number(picker.value));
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
    if (!field.open || !editor.hidden) return;
    draw();
    const active = list.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (active) list.scrollTop = active.offsetTop - list.clientHeight / 2;
  };
  field.open = !!options.open;
  return picker;
}

export type FolderPicker = ReturnType<typeof folderPicker>;
