"""Make a private snapshot for the Xado card browser. Never opens Anki for writing."""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import uuid
from contextlib import closing, contextmanager
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path

PROFILE = "User 1"
ROOT_DECK = "xado"
WORKSPACE = Path(__file__).resolve().parents[2]
LEGACY = WORKSPACE / "anki_implementation"
PRIVATE = WORKSPACE / "private"
ANKI = Path.home() / "Library/Application Support/Anki2" / PROFILE / "collection.anki2"
ICLOUD = Path.home() / "Library/Mobile Documents/iCloud~com~omz-software~Pythonista3/Documents/anki/for_pythonista/data"

sys.dont_write_bytecode = True
sys.path.insert(0, str(LEGACY))
from xado.for_pythonista import profiles, sample_by_priority as sampler
from xado.for_pythonista.get_continuous_field import state_mean
from xado.for_pythonista.parse_anki_scheduling_data import load_touch_times


class PlainText(HTMLParser):
    """Produce a display copy. Anki field values are kept verbatim separately."""
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in {"div", "br", "p", "li", "tr"}:
            self.parts.append("\n")

    def handle_data(self, data):
        self.parts.append(data)


def plain(text):
    parser = PlainText()
    parser.feed(text)
    parser.close()
    return "".join(parser.parts).strip()


@contextmanager
def snapshot(path):
    # Read a stable, private copy so SQLite can replay an existing WAL without
    # opening Anki's shared-memory index or silently ignoring recent commits.
    wal = Path(str(path) + "-wal")
    journal = Path(str(path) + "-journal")

    def stamp():
        if journal.exists():
            raise RuntimeError("Close Anki and retry after its transaction ends.")
        result = []
        for source in (path, wal):
            if source.exists():
                status = source.stat()
                result.append((status.st_ino, status.st_size, status.st_mtime_ns))
            else:
                result.append(None)
        return result

    with tempfile.TemporaryDirectory(prefix="xado-read-") as folder:
        copy = Path(folder) / path.name
        before = stamp()
        shutil.copyfile(path, copy)
        if before[1]:
            shutil.copyfile(wal, Path(str(copy) + "-wal"))
        if before != stamp():
            raise RuntimeError("Collection changed during export. Close Anki and retry.")
        with closing(sqlite3.connect(copy.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.create_collation("unicase", lambda a, b: (a.casefold() > b.casefold()) - (a.casefold() < b.casefold()))
            db.execute("pragma query_only=on")
            yield db


def read_collection(db):
    names = {r["id"]: r["name"].replace("\x1f", "::") for r in db.execute("SELECT id, name FROM decks")}
    selected = {k: v for k, v in names.items() if sampler.belongs_to_root(v, ROOT_DECK)}
    by_name = {name: did for did, name in selected.items()}
    if ROOT_DECK not in by_name:
        raise ValueError("Missing Xado root deck")
    decks = [dict(id=did, name=name, parentId=by_name.get(name.rpartition("::")[0]))
             for did, name in selected.items()]
    note_types = dict(db.execute("SELECT id, name FROM notetypes"))
    fields = {}
    for mid, name in db.execute("SELECT ntid,name FROM fields ORDER BY ntid,ord"):
        fields.setdefault(mid, []).append(name)
    templates = {(mid, ordinal): name for mid, ordinal, name in db.execute("SELECT ntid,ord,name FROM templates")}
    notes, cards = {}, []
    placeholders = ",".join("?" for _ in selected)
    rows = db.execute(f"SELECT * FROM cards WHERE did IN ({placeholders}) OR odid IN ({placeholders}) ORDER BY id DESC",
                      [*selected, *selected])
    for row in rows:
        card = dict(row)
        nid = card["nid"]
        if nid not in notes:
            note = dict(db.execute("SELECT * FROM notes WHERE id = ?", (nid,)).fetchone())
            values = note.pop("flds").split("\x1f")
            note["fields"] = dict(zip(fields[note["mid"]], values, strict=True))
            if len(note["fields"]) != len(values):
                raise ValueError(f"Duplicate field names on note {nid}")
            note["typeName"] = note_types[note["mid"]]
            note["title"] = plain(note["fields"].get("Title", values[0]))
            note["body"] = plain(note["fields"].get("Notes", ""))
            note["tags"] = note["tags"].split()
            note["touches"] = []
            note["ratings"] = {}
            notes[nid] = note
        card["template"] = templates.get((notes[nid]["mid"], card["ord"]), "")
        card["reviews"] = [dict(r) for r in db.execute("SELECT * FROM revlog WHERE cid=? ORDER BY id DESC", (card["id"],))]
        notes[nid]["touches"].extend(r["id"] for r in card["reviews"])
        # Preserve current and original decks for filtered Anki cards.
        for did in (card["did"], card["odid"]):
            if did and did not in selected:
                decks.append(dict(id=did, name=names[did], parentId=None))
                selected[did] = names[did]
        cards.append(card)
    if not cards:
        raise ValueError("Refusing to replace an existing export with an empty deck")
    return decks, notes, cards


def add_ratings(decks, notes, cards, now):
    data = profiles.user_data_dir(PROFILE)
    config = json.loads((data / "config.json").read_text())
    for directory in (data, ICLOUD / data.name):
        for nid, times in load_touch_times(directory / "touch_times.csv", notes).items():
            notes[nid]["touches"].extend(times)
    for note in notes.values():
        note["touches"] = sorted(set(note["touches"]), reverse=True)

    names = {d["id"]: d["name"] for d in decks}
    by_deck = {}
    for card in cards:
        deck = names[card["odid"] or card["did"]]
        note = notes[card["nid"]]
        by_deck.setdefault(deck, {})[card["nid"]] = dict(nid=note["id"], tags=note["tags"])
    # Xado requires a representative per populated deck. Empty decks remain
    # in the exported hierarchy but do not participate in tournaments.
    groups = {name: list(group.values()) for name, group in by_deck.items()}
    reps = sampler._representatives_by_deck(groups)
    states = []
    for field in config["fields"]:
        model = sampler.load_model(field=field, username=PROFILE)
        if model["field"] != field or model["root_deck"] != ROOT_DECK:
            raise ValueError(f"Unexpected model for {field}")
        # Keep the complete per-note state even if the note now inherits a score.
        for key, state in model["cards"].items():
            if int(key) in notes:
                states.append(dict(id=f"{field}/{key}", field=field, nid=int(key), state=state))
        normal, representative, inherited = sampler._rating_layout(reps, field, ROOT_DECK)
        for deck, group in groups.items():
            for entry in group:
                nid = entry["nid"]
                direct = deck in (representative if sampler.is_rep_card(entry) else normal)
                source = nid if direct else reps[inherited[deck]]["nid"] if deck in inherited else None
                state = model["cards"].get(str(source))
                score = None
                if state is not None:
                    times = notes[source]["touches"]
                    days = (now.timestamp() - times[0] / 1000) / 86400 if times else 7
                    score = state_mean(state, days)
                notes[nid]["ratings"][field] = {"source": source, "atExport": score}
    return states, config["fields"]


def write_snapshot(snapshot, dest):
    # Preserve Anki's tags through rating calculations, then use xado's own
    # conversion before publishing the private file. A failure leaves it intact.
    converter = Path(__file__).with_name("convert_snapshot.ts")
    tmp = tempfile.NamedTemporaryFile(dir=dest.parent, delete=False)
    try:
        with tmp:
            subprocess.run(
                ["deno", "run", "--no-config", "--no-prompt", converter],
                input=json.dumps(snapshot, ensure_ascii=False, allow_nan=False).encode("utf-8"),
                stdout=tmp, check=True,
            )
        os.replace(tmp.name, dest)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def main():
    profiles.select_user(PROFILE)
    with snapshot(ANKI) as db:
        decks, notes, cards = read_collection(db)
    now = datetime.now().astimezone()
    now = now.replace(microsecond=now.microsecond // 1000 * 1000)
    states, fields = add_ratings(decks, notes, cards, now)
    PRIVATE.mkdir(mode=0o700, exist_ok=True)
    identity = PRIVATE / (profiles.user_data_dir().name + ".id")
    if not identity.exists():
        identity.write_text(str(uuid.uuid4()))
    library_id = str(uuid.UUID(identity.read_text().strip()))
    result = {
        "format": "xado-cards-v1",
        "info": {"id": library_id, "created": now.isoformat(timespec="milliseconds"), "fields": fields,
                 "profile": PROFILE, "root": ROOT_DECK, "count": len(cards)},
        "decks": decks, "notes": list(notes.values()), "cards": cards, "states": states,
    }
    dest = PRIVATE / "xado-cards.json"
    write_snapshot(result, dest)
    print(f"Converted {len(cards)} Anki cards, {len(notes)} notes, {len(decks)} decks, {len(states)} fitted states")
    for field in fields:
        ratings = [n["ratings"][field] for n in notes.values()]
        missing = sum(r["source"] is not None and r["atExport"] is None for r in ratings)
        print(f"{field}: {sum(r['atExport'] is not None for r in ratings)} scored, {missing} missing fits")
    print(dest)


if __name__ == "__main__":
    main()
