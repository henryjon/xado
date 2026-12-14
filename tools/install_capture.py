"""One-time macOS setup. Safe to rerun without resetting capture progress."""
import json
import os
from pathlib import Path
import plistlib
import shutil
import stat
import subprocess
import sys

from capture import DATA, SOURCES, STATE, WEB, atomic_write, records

LABEL = "dev.xado.capture"
LEGACY = WEB.parent / "anki_implementation"
OLD_PATH = "~/Documents/xado/anki_implementation/links_from_capture.txt"
NEW_PATH = "~/Documents/xado/my_data/links_from_capture.txt"


def prepare():
    DATA.mkdir(mode=0o700, exist_ok=True)
    source = LEGACY / "links_from_capture.txt"
    target = SOURCES["emacs"]
    if source.exists():
        original = source.read_bytes()
        existing = target.read_bytes() if target.exists() else b""
        if not target.exists() or (original.startswith(existing) and original != existing):
            atomic_write(target, original)
        elif not existing.startswith(original):
            raise SystemExit("The two Emacs logs have diverged. Both files are unchanged.")
    if STATE.exists():
        if not isinstance(json.loads(STATE.read_text()).get("received"), list):
            raise SystemExit("Check capture_state.json before installing.")
        return
    offsets = json.loads((LEGACY / "data/link_data.json").read_text())
    seen = []
    for name, path in SOURCES.items():
        lines = path.read_text(encoding="utf-8-sig").splitlines()
        through = offsets[name + "_index"][1]
        if not isinstance(through, int) or not 0 <= through <= len(lines):
            raise SystemExit(f"Cannot confirm the previous {name} progress.")
        seen.extend(row[1] for row in records(name, lines[:through]))
        print(f"{name}: retaining the previous position of {through} lines.")
    atomic_write(STATE, json.dumps({"received": sorted(seen)}, indent=2).encode())


def update_emacs(config):
    # Resolve the symlink to the user's dotfiles and change just the two templates.
    target = config.resolve(strict=True)
    old = target.read_bytes()
    if old.count(NEW_PATH.encode()) == 2 and OLD_PATH.encode() not in old:
        return
    if old.count(OLD_PATH.encode()) != 2 or NEW_PATH.encode() in old:
        raise SystemExit("Could not identify both Emacs link templates. No change made.")
    mode = stat.S_IMODE(target.stat().st_mode)
    atomic_write(target, old.replace(OLD_PATH.encode(), NEW_PATH.encode()))
    target.chmod(mode)


def agent(deno):
    return plistlib.dumps({
        "Label": LABEL,
        "ProgramArguments": [sys.executable, "-B", str(WEB / "tools/capture.py"), deno],
        "WorkingDirectory": str(WEB),
        "RunAtLoad": True,
        "StartInterval": 60,
        "ProcessType": "Background",
        "StandardErrorPath": str(Path.home() / "Library/Logs/xado-capture.log"),
    })


def main():
    os.umask(0o077)
    deno = shutil.which("deno")
    if not deno:
        raise SystemExit("Install Deno first.")
    subprocess.run([
        deno, "run", "--no-prompt", "--allow-read=../private,wrangler.jsonc",
        "--allow-write=../private,wrangler.jsonc", "tools/provision_sync.ts",
    ], cwd=WEB, check=True)
    config = Path.home() / ".emacs.d/init.el"
    directory = Path.home() / "Library/LaunchAgents"
    plist = directory / (LABEL + ".plist")
    prepare()
    directory.mkdir(exist_ok=True)
    if not os.access(directory, os.W_OK) or not os.access(config.resolve(), os.W_OK):
        raise SystemExit("Data prepared. Run the installer in Terminal to update Emacs and LaunchAgents.")
    update_emacs(config)
    contents = agent(deno)
    atomic_write(plist, contents)
    domain = "gui/" + str(os.getuid())
    subprocess.run(["launchctl", "bootout", domain + "/" + LABEL], stderr=subprocess.DEVNULL)
    subprocess.run(["launchctl", "bootstrap", domain, plist], check=True)
    print("Installed xado capture. Restart Emacs to use the new path.")
    print("Status:", DATA / "capture_status.txt")


if __name__ == "__main__":
    main()
