"""Collect one profile's history outside the app, including retired participants."""
import json
import os
import sys
import tempfile
from pathlib import Path

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools.export_anki import (
    ANKI, PRIVATE, PROFILE, collect_history, profiles, read_collection, snapshot, touches_for,
)


def main():
    profiles.select_user(PROFILE)
    data = profiles.user_data_dir(PROFILE)
    library_id = (PRIVATE / (data.name + ".id")).read_text().strip()
    fields = json.loads((data / "config.json").read_text())["fields"]
    with snapshot(ANKI) as db:
        _, notes, cards = read_collection(db)
    history = collect_history(library_id, notes, touches_for(notes, cards), fields)
    dest = PRIVATE / "xado-history.json"
    tmp = tempfile.NamedTemporaryFile(mode="w", dir=PRIVATE, encoding="utf-8", delete=False)
    try:
        with tmp:
            json.dump(history, tmp, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        os.replace(tmp.name, dest)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    archived = sum(row["archived"] for row in history["comparisons"])
    print(f"{len(history['touches'])} touches, {len(history['comparisons'])} comparisons ({archived} archived)")
    print(dest)


if __name__ == "__main__":
    main()
