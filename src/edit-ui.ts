import type { Folder, Index, Note } from "./storage.ts";
import {
  addFolder,
  canTouchFolder,
  changeTouch,
  claimTouch,
  deleteCard,
  duration,
  editCard,
  editFolder,
  home,
  lock,
  moveCards,
  planFolderDeletion,
  touch,
  touchAndClaim,
  touchTarget,
} from "./editor.ts";
import type { CardEdit, Claim, TouchTarget } from "./editor.ts";
import { folderPicker } from "./folder-picker.ts";
import type { FolderPicker } from "./folder-picker.ts";
import {
  area,
  bar,
  button,
  details,
  input,
  label,
  modal,
  segmentedOptions,
  select,
  switchControl,
} from "./actions.ts";
import type { Actions } from "./actions.ts";
import { latestPending, validBounty } from "./history.ts";
import { itemLockouts, lockoutScope, scorePreview } from "./contract.ts";
import type { Touch } from "./history.ts";
import { itemRecurrence, mintOwner, recurrenceAt } from "./parameters.ts";
import { mintPicker } from "./mint-ui.ts";
import { recurringSwitch } from "./parameters-ui.ts";
import type { Lockout } from "./rules.ts";
import {
  folderBranch,
  folderLabel,
  folderName,
  folderTitleMode,
  itemNotes,
  itemTitle,
  urlField,
} from "./tree.ts";
import {
  element,
  homeScoreFormat,
  markActivity,
  node,
  scoreLabel,
  tagDisplay,
  timestamp,
} from "./ui.ts";
import type { CardField } from "./ui.ts";

function deleteCardButton(index: Index, actions: Actions, note: Note) {
  const remove = button("Delete card", async () => {
    const references = index.data.info.settings?.presets.filter((p) =>
      p.bounds.some((b) =>
        "nid" in b && b.nid === note.id
      )
    ) ?? [];
    const warning = references.length
      ? " This is a reference for " + references.map((p) => p.label).join(", ") +
        ". Update those presets in Settings → Contract → Presets to sample from them again."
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
        true,
        "Delete card",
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
        "You’ll need to replace references in Settings → Contract → Presets (" +
          plan.presets.join(", ") + ").",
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
      await actions.save(index, plan.apply, true);
      element<HTMLDialogElement>("edit-dialog").close();
    } finally {
      fields.disabled = false;
      remove.textContent = "Delete folder";
    }
  }, "action danger");
  return remove;
}

function parentPicker(index: Index, folder: Folder) {
  const branch = folderBranch(index, folder.id);
  return folderPicker(index, {
    label: "Parent folder",
    rootLabel: "Top level",
    selected: branch.parent.id,
    allowed: (candidate) => !branch.ids.has(candidate.id),
  });
}

function cardDestination(index: Index, selected?: Folder) {
  const id = selected?.id ??
    index.tree.root.children.find((child) => child.name.toLowerCase() === "inbox")?.id;
  return folderPicker(index, {
    label: "Folder",
    rootLabel: "No folder",
    selected: id ?? "inbox",
    extra: id === undefined ? ["inbox", "inbox"] : undefined,
  });
}

export function moveCardsDialog(index: Index, actions: Actions, selected: ReadonlySet<number>) {
  const ids = new Set(selected);
  if (!ids.size) return;
  const cards = [...ids].map((id) => index.notes.get(id)!);
  const first = home(index, cards[0]);
  const sameFolder = cards.every((note) => home(index, note).id === first.id);
  const destination = folderPicker(index, {
    label: "Folder",
    rootLabel: "No folder",
    selected: sameFolder ? first.id : "",
    open: true,
  });
  const controls: HTMLElement[] = [];
  if (cards.length > 1) {
    const list = node("ul", undefined, "move-preview");
    for (const note of cards) {
      const row = node("li");
      row.append(
        markActivity(node("span", note.title || "Untitled"), index, note),
        node("small", folderLabel(index, home(index, note)), "sub"),
      );
      list.append(row);
    }
    controls.push(details(cards.length + " selected cards", list));
  }
  controls.push(destination.field);
  const caption = cards.length === 1 ? "Move card" : "Move " + cards.length + " cards";
  const submit = modal(caption, controls, () =>
    actions.save(
      index,
      () => moveCards(index, ids, Number(destination.value)),
      true,
      "Move cards",
    ), caption);
  destination.onchange = () => {
    submit.disabled = !destination.value || (sameFolder && Number(destination.value) === first.id);
  };
  destination.onchange();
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
  title.required = false;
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
  destination: FolderPicker,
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
  refresh();
  return { field, value, refresh };
}

// Show the destination's shared value while keeping the private draft intact
// if the user changes the destination again before saving.
function mintField(index: Index, destination: FolderPicker, note?: Note) {
  const picker = mintPicker(note?.mint);
  const field = picker.field;
  const origin = node("span", undefined, "sub");
  field.append(origin);
  let draft = note?.mint ?? 0;
  function refresh() {
    if (!picker.el.disabled) draft = picker.read();
    const folder = index.folders.get(Number(destination.value));
    const owner = folder && mintOwner(index, folder);
    picker.set(owner ? owner.metadata?.mint ?? 0 : draft, !!owner);
    origin.textContent = owner ? "Inherited from " + folderLabel(index, owner) : "";
  }
  refresh();
  return { field, refresh, value: () => picker.el.disabled ? undefined : picker.read() };
}

function tagList(text: string) {
  return text.trim().split(/\s+/).filter(Boolean);
}

const tagCaption = "Tags · separate with spaces";

function tagField(index: Index, destination: FolderPicker, isFolder: boolean, note?: Note) {
  const input = textControl("Tags", note);
  const inherited = node("div");
  const controls = [label(tagCaption, input), inherited];
  if (isFolder) controls.push(node("p", "All cards and subfolders inherit these tags.", "sub"));
  function refresh() {
    inherited.replaceChildren(tagDisplay(index, Number(destination.value)));
  }
  refresh();
  return { controls, refresh, value: () => tagList(input.value) };
}

const textKeys = {
  Title: "title",
  Maction: "maction",
  Notes: "notes",
  URL: "url",
  Domain: "domain",
} as const satisfies Record<Exclude<CardField, "Tags" | "Folder">, keyof CardEdit>;

function textControl(field: Exclude<CardField, "Folder">, note?: Note) {
  switch (field) {
    case "Title": {
      const title = input(note?.title);
      title.required = true;
      return title;
    }
    case "Maction":
      return area(note?.fields.Maction ?? "", 2);
    case "Notes":
      return area(itemNotes(note));
    case "URL":
      return input(note?.fields[urlField(note)]);
    case "Domain":
      return input(note?.fields.Domain);
    case "Tags":
      return input(note?.tags.join(" "));
  }
}

export function editCardField(index: Index, actions: Actions, note: Note, field: CardField) {
  if (field === "Folder") {
    return moveCardsDialog(index, actions, new Set([note.id]));
  }
  const control = textControl(field, note);
  control.autofocus = true;
  const before = control.value;
  const controls: HTMLElement[] = [label(field === "Tags" ? tagCaption : field, control)];
  if (field === "Tags") controls.push(tagDisplay(index, home(index, note).id));
  modal("Edit " + field, controls, () => {
    if (control.value === before) return;
    const change: Partial<CardEdit> = field === "Tags"
      ? { tags: tagList(control.value) }
      : { [textKeys[field]]: control.value };
    return actions.save(index, () => editCard(index, note.id, change), false, "Edit card");
  });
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
  const title = folderInputs?.title ?? textControl("Title", note);
  if (capture) {
    title.autofocus = true;
    title.enterKeyHint = "done";
  }
  const maction = isFolder ? undefined : textControl("Maction", note);
  const notes = textControl("Notes", note);
  const url = textControl("URL", note);
  const domain = textControl("Domain", note);
  const destination = isFolder ? parentPicker(index, folder) : cardDestination(index, selected);
  const tags = tagField(index, destination, isFolder, note);
  const recurring = recurringField(index, destination, note, isFolder ? folder : undefined);
  const mint = !isFolder || folder.parameters.oneMint
    ? mintField(index, destination, note)
    : undefined;
  destination.onchange = () => {
    tags.refresh();
    recurring.refresh();
    mint?.refresh();
  };
  const metadata = [
    ...(maction ? [label("Maction", maction)] : []),
    label("Notes", notes),
    ...(mint && !capture ? [mint.field] : []),
    label("URL", url),
    label("Domain", domain),
    ...tags.controls,
    recurring.field,
  ];
  const controls: HTMLElement[] = folderInputs?.controls ?? [label("Title", title)];
  if (isFolder) {
    controls.push(
      destination.field,
      node("p", "Changing the parent moves this folder and all its contents.", "sub"),
    );
  }
  if (capture) {
    controls.push(
      destination.field,
      mint!.field,
      details("More details", ...metadata),
    );
  } else {
    controls.push(...metadata);
    if (!isFolder) controls.push(destination.field);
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
        mint: mint?.value(),
        url: url.value,
        domain: domain.value,
        tags: tags.value(),
        recurring: recurring.value(),
      };
      const destinationId = Number(destination.value);
      const moved = destinationId !== (isFolder ? folder.parentId : folder.id);
      const needsRefit = !note || moved || (values.recurring !== note.recurring &&
        itemRecurrence(index, folder, existing).affectsPriority);
      if (folderInputs) {
        const data = {
          ...values,
          name: folderInputs.name.value,
          parentId: destinationId,
          itemTitle: folderInputs.itemTitle(),
        };
        return actions.save(
          index,
          () => editFolder(index, folder, data),
          needsRefit,
          "Edit folder",
        );
      }
      const data = {
        ...values,
        title: title.value,
        maction: maction?.value,
        folder: destinationId,
      };
      return actions.save(
        index,
        () => {
          // Create a missing inbox and its first card in the same local transaction.
          if (destination.value === "inbox") {
            const next = addFolder(index, folder, "inbox");
            return editCard(next, undefined, { ...data, folder: next.data.folders.at(-1)!.id });
          }
          return editCard(index, existing?.id, data);
        },
        needsRefit,
        existing ? "Edit card" : "Add card",
      );
    },
    "Save",
    remove,
  );
}
export function newFolder(index: Index, actions: Actions, parent: Folder) {
  const { name, title, controls } = folderFields(index);
  const destination = folderPicker(index, {
    label: "Parent folder",
    rootLabel: "Top level",
    selected: parent.id,
  });
  const tags = tagField(index, destination, true);
  destination.onchange = tags.refresh;
  modal(
    "New folder",
    [...controls, destination.field, ...tags.controls],
    () =>
      actions.save(
        index,
        () =>
          addFolder(
            index,
            index.folders.get(Number(destination.value))!,
            name.value,
            title.value,
            tags.value(),
          ),
      ),
    "Create folder",
  );
}

function durationInput(prompt: string) {
  const when = input("1h", "30S, 15M, 2h, 1d, 1w, 2m, 1y");
  when.autocapitalize = "off";
  when.setAttribute("autocorrect", "off");
  when.spellcheck = false;
  const fields = [
    label(prompt, when),
    node("p", "Use 2m for two months (60 days), 2M for two minutes or 2S for two seconds.", "sub"),
  ];
  return { when, fields };
}

// The chosen date can have a different daylight saving offset from today.
function localMinute(at: number) {
  const offset = new Date(at).getTimezoneOffset() * 60000;
  return new Date(at - offset).toISOString().slice(0, 16);
}

function dateTimeInput(kind: "touch" | "lockout", current?: number) {
  const initial = current === undefined ? "" : localMinute(current);
  const date = input(initial.slice(0, 10));
  date.type = "date";
  const today = localMinute(Date.now()).slice(0, 10);
  if (kind === "touch") date.max = today;
  else date.min = today;
  date.required = true;

  // Keep the device's calendar picker, but give the clock a fixed 00–23 range.
  function clockPart(placeholder: string, count: number, value: string) {
    const options: [string, string][] = [["", placeholder]];
    for (let i = 0; i < count; i++) {
      const digits = String(i).padStart(2, "0");
      options.push([digits, digits]);
    }
    const control = select(options, value || (kind === "lockout" ? "00" : ""));
    control.required = true;
    return control;
  }
  const hour = clockPart("HH", 24, initial.slice(11, 13));
  const minute = clockPart("MM", 60, initial.slice(14, 16));
  const field = node("div", undefined, "local-time");
  field.append(
    label(kind === "touch" ? "Touch date" : "Lockout until", date),
    label("Hour (24h)", hour),
    label("Minute", minute),
  );

  function value() {
    const local = date.value + "T" + hour.value + ":" + minute.value;
    // Saving an untouched minute must preserve seconds and the exact instant
    // if this local time occurred twice during a daylight saving change.
    if (current !== undefined && local === initial) return current;
    const at = new Date(local).getTime();
    if (!Number.isFinite(at) || localMinute(at) !== local) {
      throw new Error("Choose a valid local date and time.");
    }
    return at;
  }
  return { field, value };
}

function timingInput(
  kind: "touch" | "lockout",
  { current, hint }: { current?: number; hint?: HTMLElement } = {},
) {
  const past = kind === "touch";
  const { when, fields } = durationInput(past ? "How long ago?" : "Lock for");
  const date = dateTimeInput(past ? "touch" : "lockout", current);
  const { control, option } = segmentedOptions(kind + "-timing");
  control.setAttribute("role", "radiogroup");
  control.setAttribute("aria-label", past ? "Touch time" : "Lockout timing");
  const editor = node("div");
  const now = past ? option("now", "Now", true) : undefined;
  const byDuration = option(
    "duration",
    past ? "Time ago" : "Duration",
    !past && current === undefined,
  );
  const byDate = option(past ? "at" : "until", "Date & time", current !== undefined);
  function showField() {
    // Keep both drafts, but only the selected input participates in form validation.
    if (now?.checked) return editor.replaceChildren();
    if (byDate.checked) editor.replaceChildren(date.field);
    else editor.replaceChildren(...fields);
    if (hint) editor.append(hint);
  }
  if (now) now.onchange = showField;
  byDuration.onchange = byDate.onchange = showField;
  showField();

  function value() {
    if (byDate.checked) return date.value();
    const ms = duration(when.value);
    return past ? Date.now() - ms : Date.now() + ms;
  }
  return { fields: [control, editor], value, now };
}

function lockoutTiming(index: Index, actions: Actions, current?: number) {
  const timing = timingInput("lockout", { current });
  function save(target: Pick<Lockout, "kind" | "id">) {
    const until = timing.value();
    if (until === current) return;
    return actions.save(index, () => {
      if (until <= Date.now()) throw new Error("Choose a time in the future.");
      return lock(index, { ...target, until });
    });
  }
  return { fields: timing.fields, save };
}

export function touchWithNoteButton(
  note: Note,
  record: (text: string) => unknown,
  choice?: string,
) {
  const action = button("Touch with note", () => {
    const text = area("");
    text.autofocus = true;
    modal(
      "Touch with note",
      [
        node("p", note.title || "Untitled"),
        label("Touch note", text),
      ],
      () => record(text.value),
      choice ? "Choose " + choice : "Record touch",
    );
  }, "action touch-with-note");
  action.setAttribute("aria-haspopup", "dialog");
  if (choice) action.setAttribute("aria-label", "Touch with note · " + choice + " · " + note.title);
  return action;
}

export function claimFields(score: number | Error, onNoBounty?: (checked: boolean) => void) {
  const { control, el: none } = switchControl("No bounty", false);
  const amount = node("fieldset");
  const factor = input("", "0 to 1");
  factor.type = "number";
  factor.name = "bounty";
  factor.inputMode = "decimal";
  factor.min = "0";
  factor.max = "1";
  factor.step = "any";
  factor.required = true;
  const note = area("", 3);
  const preview = node("output", "", "sub bounty-preview");
  const shortcuts = node("div", undefined, "bounty-options");
  const value = () => factor.value.trim() ? Number(factor.value) : NaN;
  function update() {
    amount.hidden = amount.disabled = none.checked || typeof score !== "number";
    const bounty = value();
    preview.textContent = none.checked
      ? "No score will be saved."
      : typeof score === "number" && validBounty(bounty)
      ? "Points · " + homeScoreFormat.format(score * bounty)
      : "";
    for (const choice of choices) {
      choice.el.setAttribute("aria-pressed", String(bounty === choice.bounty));
    }
  }
  const choices = [0, .25, .5, .75, 1].map((bounty) => {
    const el = button(bounty * 100 + "%", () => {
      factor.value = String(bounty);
      update();
    });
    shortcuts.append(el);
    return { el, bounty };
  });
  amount.append(label("Bounty factor (0–1)", factor), shortcuts);
  none.onchange = () => {
    update();
    onNoBounty?.(none.checked);
  };
  factor.oninput = update;
  update();
  return {
    controls: [control, amount, preview, label("Note (optional)", note)],
    read: (): Claim => {
      if (none.checked) return { noBounty: true, note: note.value };
      if (typeof score !== "number") throw score;
      return { bounty: value(), note: note.value };
    },
  };
}

export function claimButton(index: Index, actions: Actions, target: TouchTarget) {
  const open = button("Claim", () => {
    const { index: ready, note } = touchTarget(index, target);
    const score = scorePreview(ready, note);
    const warning = node(
      "p",
      "This uses the score at claim time. Points go to the earlier touch time.",
      "notice",
    );
    const timing = timingInput("touch", { hint: warning });
    const currentScore = typeof score === "number"
      ? scoreLabel(score, "Current score")
      : node("p", score.message + " You can still choose No bounty.", "notice");
    const fields = claimFields(score, (noBounty) => {
      warning.hidden = currentScore.hidden = noBounty;
    });
    modal("Claim", [
      markActivity(node("p", itemTitle(ready, note) || "Untitled"), ready, note),
      ...timing.fields,
      currentScore,
      ...fields.controls,
    ], () => {
      const at = timing.now?.checked ? undefined : timing.value();
      const claim = fields.read();
      return actions.save(index, () => touchAndClaim(ready, note.id, claim, at));
    }, "Save touch");
  });
  open.setAttribute("aria-haspopup", "dialog");
  return open;
}

export function touchButtons(index: Index, actions: Actions, target: TouchTarget) {
  const nid = typeof target === "number" ? target : target.metadata?.id;
  const event = nid && latestPending(index, nid);
  if (event) {
    const open = button("Claim", () => {
      const fields = claimFields(event.score);
      modal(
        "Claim",
        [
          node("p", event.title || "Untitled"),
          node("p", "Touched " + timestamp.format(event.at), "sub"),
          scoreLabel(event.score, "Score at touch"),
          ...(event.note ? [node("p", event.note, "body-text")] : []),
          ...fields.controls,
        ],
        () => actions.save(index, () => claimTouch(index, event.id, fields.read())),
        "Claim",
      );
    });
    open.setAttribute("aria-haspopup", "dialog");
    return [open];
  }
  if (typeof target !== "number" && !canTouchFolder(index, target)) return [];
  return [
    button("Touch now", () => actions.save(index, () => touch(index, target))),
    claimButton(index, actions, target),
  ];
}

export function lockoutButton(index: Index, actions: Actions, item: Note | Folder) {
  return button("Lockout", () => {
    const timing = lockoutTiming(index, actions);
    const { card, folder, folders } = lockoutScope(index, item);
    const scope = folderPicker(index, {
      label: "Lockout scope",
      selected: card ? "note" : folder.id,
      extra: card ? ["note", "Lock this card"] : undefined,
      allowed: (candidate) => folders.has(candidate.id),
    });
    const title = "schedules" in item ? itemTitle(index, item) : folderName(item);
    modal("Lockout", [
      markActivity(node("p", title), index, item),
      scope.field,
      node(
        "p",
        card
          ? "Choosing a folder locks all cards in it and its subfolders."
          : "This locks all cards in the selected folder and its subfolders.",
      ),
      ...timing.fields,
    ], () => {
      return timing.save(
        card && scope.value === "note"
          ? { kind: "note", id: card.id }
          : { kind: "folder", id: Number(scope.value) },
      );
    }, "Apply lockout");
  });
}

export function historyButtons(actions: Actions, note: Note) {
  return [
    button("View touches", () => actions.go("#touches/" + note.id)),
    button("View comparisons", () => actions.go("#comparisons/" + note.id)),
  ];
}

export function touchActions(index: Index, actions: Actions, event: Touch, title: string) {
  const edit = button("Edit touch", () => {
    const date = dateTimeInput("touch", event.at);
    modal("Edit touch", [
      markActivity(node("p", title), index, index.sources.get(event.nid)),
      date.field,
      node(
        "p",
        event.score === undefined
          ? "This touch will stay unscored."
          : "The original Score will move with this touch.",
        "sub",
      ),
    ], () => {
      const at = date.value();
      if (at === event.at) return;
      return actions.save(index, () => changeTouch(index, event, { at }));
    });
  });
  const remove = button("Delete touch", () => {
    const question = "Delete this touch for “" + title + "” from " + timestamp.format(event.at) +
      "?";
    if (
      !confirm(
        question + "\n\nThis removes the touch, its note and any points from all synced devices.",
      )
    ) return;
    return actions.save(index, () => changeTouch(index, event, { delete: true }));
  }, "action danger");
  return bar(edit, remove);
}

function editLockout(
  index: Index,
  actions: Actions,
  entry: Lockout,
  source: string,
  impact: string,
) {
  const timing = lockoutTiming(index, actions, entry.until);
  const fields = [node("p", source), ...timing.fields];
  if (impact) fields.push(node("p", impact, "sub"));
  modal("Edit lockout", fields, () => timing.save(entry), "Save lockout");
}

function lockoutList(index: Index, actions: Actions, entries: Lockout[]) {
  const list = node("ul");
  for (const entry of entries) {
    const { kind, id, until } = entry;
    const source = kind === "note"
      ? "This card"
      : id === index.tree.root.id
      ? "All cards"
      : "Folder · " + folderLabel(index, index.folders.get(id)!);
    const impact = kind === "note"
      ? ""
      : id === index.tree.root.id
      ? "This change affects every card in your library."
      : "This change affects every card in this folder and its subfolders.";
    const row = node("li");
    const time = node("time", "Until " + timestamp.format(until));
    time.dateTime = new Date(until).toISOString();
    const edit = button("Edit", () => editLockout(index, actions, entry, source, impact));
    const remove = button("Delete", () => {
      const question = "Delete this lockout?\n\n" + source + " · " + time.textContent;
      if (!confirm(impact ? question + "\n\n" + impact : question)) return;
      return actions.save(index, () => lock(index, { ...entry, until: 0 }));
    }, "action danger");
    edit.setAttribute("aria-label", "Edit lockout · " + source);
    remove.setAttribute("aria-label", "Delete lockout · " + source);
    const controls = node("div", undefined, "lockout-actions");
    controls.append(edit, remove);
    row.append(node("span", source), time, controls);
    list.append(row);
  }
  return list;
}

export function lockoutPanel(index: Index, actions: Actions, item: Note | Folder) {
  const lockouts = node("section", undefined, "paper panel active-lockouts");

  // Edits create a new view. Timer refreshes only need to remove expired
  // rows, so leave the buttons and keyboard focus intact between expiries.
  let shown = -1;
  function refresh() {
    const entries = itemLockouts(index, item);
    if (entries.length === shown) return;
    shown = entries.length;
    lockouts.hidden = !shown;
    lockouts.replaceChildren();
    if (shown) lockouts.append(node("h2", "Active lockouts"), lockoutList(index, actions, entries));
  }
  return { lockouts, refresh };
}

export function cardViews(index: Index, actions: Actions, note: Note) {
  const buttons = bar(...historyButtons(actions, note));
  buttons.className = "tools card-views";
  return { buttons, ...lockoutPanel(index, actions, note) };
}

export function cardActions(index: Index, actions: Actions, note: Note) {
  const folder = home(index, note);
  return bar(
    button("Edit card", () => edit(index, actions, folder, note), "action primary"),
    ...touchButtons(index, actions, note.id),
    lockoutButton(index, actions, note),
    button("Rate", () => actions.go("#competitions/" + note.id)),
    deleteCardButton(index, actions, note),
  );
}
