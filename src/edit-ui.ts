import type { Folder, Index, Note } from "./storage.ts";
import {
  addFolder,
  deleteCard,
  duration,
  editCard,
  editFolder,
  home,
  lock,
  planFolderDeletion,
  touch,
} from "./editor.ts";
import {
  area,
  bar,
  button,
  details,
  input,
  label,
  modal,
  select,
  switchControl,
} from "./actions.ts";
import type { Actions } from "./actions.ts";
import { cardLockouts } from "./contract.ts";
import { itemRecurrence, recurrenceAt } from "./parameters.ts";
import { recurringSwitch } from "./parameters-ui.ts";
import type { Lockout } from "./rules.ts";
import { folderBranch, folderLabel, folderName, folderTitleMode, itemNotes } from "./tree.ts";
import { element, node, timestamp } from "./ui.ts";

function deleteCardButton(index: Index, actions: Actions, note: Note) {
  const remove = button("Delete card", async () => {
    const references = index.data.info.settings?.presets.filter((p) =>
      p.bounds.some((b) => b.nid === note.id)
    ) ?? [];
    const warning = references.length
      ? " This is a reference for " + references.map((p) => p.label).join(", ") +
        ". Update those presets in Settings → Contract presets to sample from them again."
      : "";
    if (
      !confirm(
        "Delete “" + (note.title || "Untitled") +
          "” from this library? Its touches and comparisons will remain." + warning,
      )
    ) return;
    const dialog = remove.form?.closest("dialog");
    remove.textContent = "Deleting…";
    try {
      await actions.save(
        index,
        () => deleteCard(index, note.id),
        Object.keys(index.data.info.fields),
      );
      dialog?.close();
    } finally {
      remove.textContent = "Delete card";
    }
  }, "action danger");
  return remove;
}

function deleteFolderButton(index: Index, actions: Actions, folder: Folder) {
  const remove = button("Delete folder", async () => {
    const plan = planFolderDeletion(index, folder.id);
    const count = (n: number, name: string) =>
      n.toLocaleString() + " " + name + (n === 1 ? "" : "s");
    const lines = [
      "Delete “" + folderLabel(index, folder) + "” and all its contents?",
      "This includes " + count(plan.cardCount, "card") + " and " +
      count(plan.subfolderCount, "subfolder") + " in total.",
      "Touches and comparisons will remain. The deletion syncs to linked devices and cannot be undone.",
    ];
    if (plan.presets.length) {
      lines.push(
        "You’ll need to replace references in Contract presets (" + plan.presets.join(", ") + ").",
      );
    }
    if (plan.requirements.length) {
      lines.push(
        "Review the folder paths in Requirements (" + plan.requirements.join(", ") + ").",
      );
    }
    if (!confirm(lines.join("\n\n"))) return;
    const fields = remove.closest("fieldset")!;
    fields.disabled = true;
    remove.textContent = "Deleting…";
    try {
      await actions.save(index, plan.apply, Object.keys(index.data.info.fields));
      element<HTMLDialogElement>("edit-dialog").close();
    } finally {
      fields.disabled = false;
      remove.textContent = "Delete folder";
    }
  }, "action danger");
  return remove;
}

function folderOptions(index: Index, rootLabel: string, exclude?: Set<number>) {
  const { root, byId } = index.tree;
  const options: [number, string][] = [[root.id, rootLabel]];
  const folders = index.data.folders.filter((d) =>
    d.id !== root.id && byId.has(d.id) && !exclude?.has(d.id)
  ).sort((a, b) => a.name.localeCompare(b.name));
  for (const folder of folders) options.push([folder.id, folderLabel(index, folder)]);
  return options;
}

function parentPicker(index: Index, folder: Folder) {
  const branch = folderBranch(index, folder.id);
  return select(folderOptions(index, "Top level", branch.ids), branch.parent.id);
}

function folderPicker(index: Index, selected?: Folder) {
  const options = folderOptions(index, "No folder");
  if (selected) return select(options, selected.id);
  const inbox = index.tree.root.children.find((child) => child.name.toLowerCase() === "inbox");
  if (inbox) return select(options, inbox.id);
  return select([["inbox", "inbox"], ...options], "inbox");
}

function folderFields(index: Index, folder?: Folder) {
  const name = input(folder && folderName(folder));
  name.required = true;
  const mode = folder && folderTitleMode(index, folder);
  const initial = mode === "custom" ? folder?.metadata?.title : "";
  const title = input(
    initial,
    folder && mode === "path" ? folderLabel(index, folder) : "Defaults to folder name",
  );
  return {
    controls: [label("Folder name", name), label("Title", title)],
    name,
    title,
    itemTitle: () => title.value === initial ? undefined : title.value,
  };
}

// Keep the draft choice separate from the checked state shown while inherited.
function recurringField(
  index: Index,
  destination: HTMLSelectElement,
  note?: Note,
  folder?: Folder,
) {
  const field = node("div", undefined, "recurring-field");
  let preference = !!note?.recurring;
  let input: HTMLInputElement | undefined;
  const value = () => input && !input.disabled ? input.checked : preference;
  function refresh() {
    preference = value();
    const state = recurrenceAt(index, Number(destination.value), preference, folder);
    field.hidden = !state.available;
    input = undefined;
    field.replaceChildren();
    if (!state.available) return;
    const { control, el } = recurringSwitch(index, "edit-recurring", state);
    input = el;
    field.append(control);
  }
  destination.onchange = refresh;
  refresh();
  return { field, value };
}

export function edit(
  index: Index,
  actions: Actions,
  selected?: Folder,
  existing?: Note,
  isFolder = false,
) {
  const capture = !selected;
  const folder = selected ?? index.folders.get(index.tree.root.id)!;
  if (isFolder && folder.id === index.tree.root.id) return;
  const note = isFolder ? folder.metadata : existing;
  const folderInputs = isFolder ? folderFields(index, folder) : undefined;
  const title = folderInputs?.title ?? input(note?.title);
  title.required = !isFolder;
  if (capture) {
    title.autofocus = true;
    title.enterKeyHint = "done";
  }
  const maction = isFolder ? undefined : area(note?.fields.Maction ?? "", 2);
  const notes = area(itemNotes(note));
  const url = input(note?.fields.Url);
  const domain = input(note?.fields.Domain);
  const tags = input(note?.tags.join(" "));
  const live = isFolder ? undefined : switchControl("Live", !!note?.live);
  const destination = isFolder ? parentPicker(index, folder) : folderPicker(index, selected);
  const recurring = recurringField(index, destination, note, isFolder ? folder : undefined);
  const metadata = [
    ...(maction ? [label("Maction", maction)] : []),
    label("Notes", notes),
    label("URL", url),
    label("Domain", domain),
    label("Tags · separate with spaces", tags),
    recurring.field,
  ];
  if (live) metadata.push(live.control);
  const controls: HTMLElement[] = folderInputs?.controls ?? [label("Title", title)];
  if (isFolder) {
    controls.push(
      label("Parent folder", destination),
      node("p", "Changing the parent moves this folder and all its contents.", "sub"),
    );
  }
  if (capture) {
    controls.push(
      label("Folder", destination),
      details("More details", ...metadata),
    );
  } else {
    controls.push(...metadata);
    if (!isFolder) controls.push(label("Folder", destination));
  }
  const remove = existing
    ? deleteCardButton(index, actions, existing)
    : isFolder
    ? deleteFolderButton(index, actions, folder)
    : undefined;
  modal(
    isFolder ? "Edit folder details" : existing ? "Edit card" : "New card",
    controls,
    () => {
      const values = {
        notes: notes.value,
        url: url.value,
        domain: domain.value,
        tags: tags.value.trim().split(/\s+/).filter(Boolean),
        recurring: recurring.value(),
      };
      const destinationId = Number(destination.value);
      const moved = destinationId !== (isFolder ? folder.parentId : folder.id);
      // A new ancestor can change every inherited parameter and tournament.
      const fields = !note || moved
        ? Object.keys(index.data.info.fields)
        : values.recurring !== note.recurring &&
            itemRecurrence(index, folder, existing).affectsPriority
        ? ["Priority"]
        : [];
      if (folderInputs) {
        const data = {
          ...values,
          name: folderInputs.name.value,
          parentId: destinationId,
          itemTitle: folderInputs.itemTitle(),
        };
        return actions.save(index, () => editFolder(index, folder, data), fields);
      }
      const data = {
        ...values,
        title: title.value,
        maction: maction?.value,
        live: live?.el.checked,
        folder: destinationId,
      };
      return actions.save(index, () => {
        // Create a missing inbox and its first card in the same local transaction.
        if (destination.value === "inbox") {
          const next = addFolder(index, folder, "inbox");
          return editCard(next, undefined, { ...data, folder: next.data.folders.at(-1)!.id });
        }
        return editCard(index, existing?.id, data);
      }, fields);
    },
    "Save",
    remove,
  );
}
export function newFolder(index: Index, actions: Actions, parent: Folder) {
  const { name, title, controls } = folderFields(index);
  modal(
    "New folder",
    parent.id === index.tree.root.id
      ? controls
      : [node("p", folderLabel(index, parent)), ...controls],
    () => actions.save(index, () => addFolder(index, parent, name.value, title.value)),
    "Create folder",
  );
}

export function timingButtons(
  index: Index,
  actions: Actions,
  note: Note,
  folder: Folder,
  score?: number,
) {
  function durationInput(prompt: string) {
    const when = input("1h", "30m, 2h, 1d, 1w");
    const fields = [
      label(prompt, when),
      node("p", "Use 30m for 30 minutes, 2h for 2 hours or 1d for a day.", "sub"),
    ];
    return { when, fields };
  }
  const backdate = button("Backdate", () => {
    const { when, fields } = durationInput("How long ago?");
    modal("Backdate a touch", [node("p", note.title), ...fields], () => {
      const ms = duration(when.value);
      return actions.save(index, () => touch(index, note.id, Date.now() - ms, score));
    }, "Record touch");
  });
  const lockout = button("Lockout", () => {
    const { when, fields } = durationInput("Duration");
    const scopes: [string, string][] = [["note", "Lock this card"]];
    for (let f = index.tree.byId.get(folder.id); f?.parent; f = f.parent) {
      scopes.push([String(f.id), "Lock " + folderLabel(index, index.folders.get(f.id)!)]);
    }
    const scope = select(scopes, "note");
    modal("Lockout", [
      node("p", note.title),
      label("Lockout scope", scope),
      node("p", "Temporarily exclude this selection from Contract."),
      ...fields,
    ], () => {
      const target = scope.value;
      const ms = duration(when.value);
      return actions.save(index, () =>
        lock(index, {
          kind: target === "note" ? "note" : "folder",
          id: target === "note" ? note.id : Number(target),
          until: Date.now() + ms,
        }));
    }, "Apply lockout");
  });
  return [backdate, lockout];
}

export function historyButtons(actions: Actions, note: Note) {
  return [
    button("View touches", () => actions.go("#touches/" + note.id)),
    button("View comparisons", () => actions.go("#comparisons/" + note.id)),
  ];
}

function lockoutList(index: Index, entries: Lockout[]) {
  const list = node("ul");
  for (const { kind, id, until } of entries) {
    const source = kind === "note"
      ? "This card"
      : id === index.tree.root.id
      ? "All cards"
      : "Folder · " + folderLabel(index, index.folders.get(id)!);
    const row = node("li");
    const time = node("time", "Until " + timestamp.format(until));
    time.dateTime = new Date(until).toISOString();
    row.append(node("span", source), time);
    list.append(row);
  }
  return list;
}

export function cardViews(index: Index, actions: Actions, note: Note) {
  const lockouts = node("section", undefined, "paper panel");
  lockouts.id = "card-lockouts";
  lockouts.hidden = true;
  const toggle = button("View lockouts", () => {
    lockouts.hidden = !lockouts.hidden;
    toggle.setAttribute("aria-expanded", String(!lockouts.hidden));
    if (!lockouts.hidden) refresh();
  });
  toggle.setAttribute("aria-controls", lockouts.id);
  toggle.setAttribute("aria-expanded", "false");
  const buttons = bar(...historyButtons(actions, note), toggle);
  buttons.className = "tools card-views";

  function refresh() {
    const entries = cardLockouts(index, note);
    toggle.textContent = entries.length
      ? "View lockouts (" + entries.length + ")"
      : "View lockouts";
    if (lockouts.hidden) return;
    lockouts.replaceChildren(
      node("h2", "Active lockouts"),
      entries.length ? lockoutList(index, entries) : node("p", "No active lockouts."),
    );
  }
  return { buttons, lockouts, refresh };
}

export function cardActions(index: Index, actions: Actions, note: Note) {
  const folder = home(index, note);
  return bar(
    button("Edit card", () => edit(index, actions, folder, note), "action primary"),
    button("Touch now", () => actions.save(index, () => touch(index, note.id))),
    ...timingButtons(index, actions, note, folder),
    button("Rate", () => actions.go("#competitions/" + note.id)),
    deleteCardButton(index, actions, note),
  );
}
