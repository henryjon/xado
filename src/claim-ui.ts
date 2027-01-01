import { bar, button, details, message, panel } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { claimTouch, home } from "./editor.ts";
import { claimFields, lockoutButton } from "./edit-ui.ts";
import { lockedUntil } from "./contract.ts";
import type { PendingTouch } from "./history.ts";
import type { Index } from "./storage.ts";
import { folderLabel, itemTitle } from "./tree.ts";
import { cardTable, itemRoute, markTitle, node, scoreLabel, timestamp } from "./ui.ts";

function liveTable(
  index: Index,
  actions: Actions,
  queue: PendingTouch[],
  select: (ids: string[]) => void,
  label: string,
) {
  const { wrap, body } = cardTable(label, "live-cards", ["Title", "Folder", "Actions"]);
  for (const event of queue) {
    const { nid } = event;
    const note = index.sources.get(nid);
    const text = (note && itemTitle(index, note)) || event.title || "Untitled";
    const row = node("tr"), title = node("td"), action = node("td");
    const when = timestamp.format(event.at);
    const claim = button("Claim", () => select([event.id]), "action primary");
    claim.setAttribute("aria-label", "Claim · " + text + " · " + when);
    action.append(claim);
    let path = "Deleted";
    if (note) {
      const link = button(text, () => actions.go(itemRoute(index, nid)), "match");
      title.append(markTitle(link, index, note));
      path = folderLabel(index, home(index, note));
      const lockout = lockoutButton(index, actions, note);
      lockout.setAttribute("aria-label", "Lockout · " + text);
      action.append(lockout);
    } else title.append(node("span", text));
    title.append(node("span", when, "sub"), scoreLabel(event.score));
    if (event.note) title.append(node("span", event.note, "sub touch-preview"));
    row.append(title, node("td", path), action);
    body.append(row);
  }
  return wrap;
}

export function liveCardsView(count: HTMLElement, root: HTMLElement, actions: Actions) {
  // Keep the selected IDs stable across sync. A new arrival must never
  // become the next step of a single-touch claim.
  let batch: string[] = [];
  const drafts = new Map<string, ReturnType<typeof claimFields>>();
  let lockedOpen = false;
  return function render(index: Index | null) {
    const queue = index ? [...index.pendingClaims.values()].flat().sort((a, b) => b.at - a.at) : [];
    count.textContent = String(queue.length);

    const pending = new Map(queue.map((event) => [event.id, event]));
    batch = batch.filter((id) => pending.has(id));
    for (const id of drafts.keys()) {
      if (!pending.has(id)) drafts.delete(id);
    }
    root.replaceChildren();
    if (!index || !queue.length) {
      lockedOpen = false;
      root.append(node("p", "No touches waiting to be claimed.", "sub"));
      return;
    }
    function select(ids: string[]) {
      batch = ids;
      render(index);
    }
    if (!batch.length) {
      const now = Date.now();
      const unlocked: PendingTouch[] = [], locked: PendingTouch[] = [];
      for (const event of queue) {
        const note = index.sources.get(event.nid);
        (note && lockedUntil(index, note) > now ? locked : unlocked).push(event);
      }
      if (queue.length > 1) {
        root.append(bar(button("Claim all", () => select(queue.map((t) => t.id)))));
      }
      if (unlocked.length) root.append(liveTable(index, actions, unlocked, select, "Live cards"));
      if (locked.length) {
        const section = details(
          "Locked · " + locked.length,
          liveTable(index, actions, locked, select, "Locked Live cards"),
        );
        section.open = lockedOpen;
        section.ontoggle = () => lockedOpen = section.open;
        root.append(section);
      } else lockedOpen = false;
      return;
    }
    const event = pending.get(batch[0])!;
    const fields = drafts.get(event.id) ?? claimFields(event.score);
    drafts.set(event.id, fields);
    const card = panel();
    card.className += " claim-view";
    card.append(
      node("h2", event.title || index.sources.get(event.nid)?.title || "Untitled"),
      node("p", "Touched " + timestamp.format(event.at), "sub"),
      scoreLabel(event.score, "Score at touch"),
    );
    if (event.note) card.append(node("p", event.note, "body-text"));
    const form = node("form");
    const controls = node("fieldset");
    const status = node("p", "", "notice");
    status.setAttribute("role", "alert");
    const submit = node("button", "Claim", "action primary");
    submit.type = "submit";
    const buttons = bar(submit);
    if (batch.length > 1) {
      buttons.append(button("Later", () => select([...batch.slice(1), batch[0]])));
    }
    buttons.append(button("Back to list", () => select([])));
    controls.append(...fields.controls, status, buttons);
    form.append(controls);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (controls.disabled) return;
      controls.disabled = true;
      try {
        await actions.save(index, () => claimTouch(index, event.id, fields.read()));
      } catch (error) {
        controls.disabled = false;
        status.textContent = message(error);
      }
    };
    card.append(form);
    root.append(node("div", batch.length + " remaining", "sub"), card);
  };
}
