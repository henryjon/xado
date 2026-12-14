import type { Deck, Index, Note } from "./storage.ts";
import {
  addFolder,
  deleteCard,
  duration,
  editCard,
  editFolder,
  ensureFolder,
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
  toggle,
} from "./actions.ts";
import type { Actions } from "./actions.ts";
import { cardLockouts } from "./contract.ts";
import { itemRecurrence, modeFor } from "./parameters.ts";
import { folderLabel, itemTitle } from "./tree.ts";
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

function deleteFolderButton(index: Index, actions: Actions, deck: Deck) {
  const remove = button("Delete folder", async () => {
    const plan = planFolderDeletion(index, deck.id);
    const count = (n: number, name: string) =>
      n.toLocaleString() + " " + name + (n === 1 ? "" : "s");
    const lines = [
      "Delete “" + folderLabel(index, deck) + "” and all its contents?",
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

function folderPicker(index: Index, selected?: Deck) {
  const decks = index.data.decks.filter((d) => index.tree.byId.has(d.id)).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const options = decks.map((d): [number, string] => [d.id, folderLabel(index, d)]);
  if (selected) return select(options, selected.id);
  const inbox = index.tree.root.children.find((child) => child.name.toLowerCase() === "inbox");
  if (inbox) return select(options, inbox.id);
  return select([["inbox", "inbox"], ...options], "inbox");
}

export function edit(
  index: Index,
  actions: Actions,
  selected?: Deck,
  existing?: Note,
  folder = false,
) {
  const capture = !selected;
  const deck = selected ?? index.decks.get(index.tree.root.id)!;
  if (folder && deck.id === index.tree.root.id) return;
  const note = folder ? deck.metadata : existing;
  const shownTitle = note ? itemTitle(index, note) : folder ? deck.name.split("::").at(-1)! : "";
  const title = input(shownTitle);
  title.required = true;
  if (capture) {
    title.autofocus = true;
    title.enterKeyHint = "done";
  }
  const notes = area(note?.body || note?.fields.Notes || "");
  const url = input(note?.fields.Url);
  const domain = input(note?.fields.Domain);
  const tags = input(
    note?.tags.filter((t) => !folder || !/^rep$|^rec::priority$/i.test(t)).join(" "),
  );
  const recurring = !folder || modeFor(deck, "Priority")
    ? switchControl("Recurring", !!note?.recurring)
    : undefined;
  const live = folder ? undefined : switchControl("Live", !!note?.live);
  const suspended = toggle("Suspend in Contract", existing?.schedules[0].queue === -1);
  const destination = folderPicker(index, selected);
  const metadata = [
    label("Notes", notes),
    label("URL", url),
    label("Domain", domain),
    label("Tags · separate with spaces", tags),
  ];
  if (recurring) metadata.push(recurring.control);
  if (live) metadata.push(live.control);
  const controls: HTMLElement[] = [label("Title", title)];
  if (capture) {
    controls.push(
      label("Folder", destination),
      details("More details", ...metadata, suspended.control),
    );
  } else {
    controls.push(...metadata);
    if (!folder) controls.push(label("Folder", destination), suspended.control);
  }
  const remove = existing
    ? deleteCardButton(index, actions, existing)
    : folder
    ? deleteFolderButton(index, actions, deck)
    : undefined;
  modal(
    folder ? "Edit folder details" : existing ? "Edit card" : "New card",
    controls,
    () => {
      const data = {
        title: note && title.value === shownTitle ? note.title : title.value,
        notes: notes.value,
        url: url.value,
        domain: domain.value,
        tags: tags.value.trim().split(/\s+/).filter(Boolean),
        recurring: recurring?.el.checked ?? note?.recurring ?? false,
        live: live?.el.checked,
        suspended: suspended.el.checked,
        deck: Number(destination.value),
      };
      const fields = !note || data.deck !== deck.id
        ? Object.keys(index.data.info.fields)
        : data.recurring !== note.recurring && itemRecurrence(index, deck, existing).affectsPriority
        ? ["Priority"]
        : [];
      return actions.save(index, () => {
        // Create a missing inbox and its first card in the same local transaction.
        if (destination.value === "inbox") {
          const next = addFolder(index, deck, "inbox");
          return editCard(next, undefined, { ...data, deck: next.data.decks.at(-1)!.id });
        }
        if (!folder) return editCard(index, existing?.id, data);
        const ready = ensureFolder(index, deck);
        return editFolder(ready, ready.decks.get(deck.id)!, data);
      }, fields);
    },
    "Save",
    remove,
  );
}
export function newFolder(index: Index, actions: Actions, parent: Deck) {
  const name = input();
  name.required = true;
  modal(
    "New folder",
    parent.id === index.tree.root.id
      ? [label("Name", name)]
      : [node("p", folderLabel(index, parent)), label("Name", name)],
    () => actions.save(index, () => addFolder(index, parent, name.value)),
    "Create folder",
  );
}

export function timingButtons(index: Index, actions: Actions, note: Note, deck: Deck) {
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
      return actions.save(index, () => touch(index, note.id, Date.now() - ms));
    }, "Record touch");
  });
  const lockout = button("Lockout", () => {
    const { when, fields } = durationInput("Duration");
    const scopes: [string, string][] = [["note", "Lock this card"]];
    for (let f = index.tree.byId.get(deck.id); f?.parent; f = f.parent) {
      scopes.push([String(f.id), "Lock " + folderLabel(index, index.decks.get(f.id)!)]);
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
          kind: target === "note" ? "note" : "deck",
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

export function renderCardLockouts(root: HTMLElement, index: Index, note: Note) {
  const entries = cardLockouts(index, note);
  root.replaceChildren();
  root.hidden = !entries.length;
  if (!entries.length) return;
  const list = node("ul");
  for (const { kind, id, until } of entries) {
    const source = kind === "note"
      ? "This card"
      : id === index.tree.root.id
      ? "All cards"
      : "Folder · " + folderLabel(index, index.decks.get(id)!);
    const row = node("li");
    const time = node("time", "Until " + timestamp.format(until));
    time.dateTime = new Date(until).toISOString();
    row.append(node("span", source), time);
    list.append(row);
  }
  root.append(node("h2", "Active lockouts"), list);
}

export function cardActions(index: Index, actions: Actions, note: Note) {
  const deck = home(index, note);
  return bar(
    button("Edit card", () => edit(index, actions, deck, note), "action primary"),
    button("Touch now", () => actions.save(index, () => touch(index, note.id))),
    ...timingButtons(index, actions, note, deck),
    ...historyButtons(actions, note),
    deleteCardButton(index, actions, note),
  );
}
