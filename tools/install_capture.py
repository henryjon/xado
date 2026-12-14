"""One-time macOS setup. Safe to rerun without resetting capture progress."""
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys

from capture import DATA, SOURCES, STATE, WEB, atomic_write, records

LABEL = "dev.xado.capture"


def prepare():
    DATA.mkdir(mode=0o700, exist_ok=True)
    target = SOURCES["emacs"]
    if not target.exists():
        target.touch(mode=0o600)
    if STATE.exists():
        if not isinstance(json.loads(STATE.read_text()).get("received"), list):
            raise SystemExit("Check capture_state.json before installing.")
        return

    # A new installation follows appends without replaying existing logs.
    seen = []
    for name, path in SOURCES.items():
        lines = path.read_text(encoding="utf-8-sig").splitlines()
        seen.extend(row[1] for row in records(name, lines))
    atomic_write(STATE, json.dumps({"received": sorted(seen)}, indent=2).encode())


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
    directory = Path.home() / "Library/LaunchAgents"
    plist = directory / (LABEL + ".plist")
    prepare()
    directory.mkdir(exist_ok=True)
    if not os.access(directory, os.W_OK):
        raise SystemExit("Data prepared. Run the installer in Terminal to update LaunchAgents.")
    contents = agent(deno)
    atomic_write(plist, contents)
    domain = "gui/" + str(os.getuid())
    subprocess.run(["launchctl", "bootout", domain + "/" + LABEL], stderr=subprocess.DEVNULL)
    subprocess.run(["launchctl", "bootstrap", domain, plist], check=True)
    print("Installed xado capture.")
    print("Status:", DATA / "capture_status.txt")


if __name__ == "__main__":
    main()
