"""One pass over the private capture logs, run by the user's Mac LaunchAgent."""
from collections import Counter
import datetime
import fcntl
import hashlib
from html.parser import HTMLParser
import http.client
import ipaddress
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from urllib.parse import quote, urljoin, urlsplit, urlunsplit

WEB = Path(__file__).resolve().parents[1]
DATA = WEB.parent / "my_data"
STATE = DATA / "capture_state.json"
SOURCES = {
    "shortcuts": Path.home() / "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/links.txt",
    "emacs": DATA / "links_from_capture.txt",
}
HOST = "xado.hjgiles001.workers.dev"
MAX_BYTES = 1024 * 1024


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, path)


def parse_url(value):
    url = urlsplit(value)
    if (url.scheme not in ("https", "http") or not url.hostname or url.username is not None
            or any(c.isspace() or c in "\\\x00" for c in value) or url.port == 0):
        raise ValueError("Invalid link")
    return url


def page(address):
    # Check every redirect. Connect to the checked address and keep
    # the original hostname for HTTPS certificate verification.
    for _ in range(6):
        url = parse_url(address)
        host = url.hostname.encode("idna").decode("ascii")
        tls = url.scheme == "https"
        port = url.port or (443 if tls else 80)
        if port not in (80, 443) or "." not in host or host.endswith(".local"):
            raise ValueError("No public title lookup")
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        ips = [ipaddress.ip_address(row[4][0]) for row in addresses]
        if not ips or any(not ip.is_global or ip.is_multicast for ip in ips):
            raise ValueError("No public title lookup")
        conn = http.client.HTTPConnection(host, port, timeout=8)
        try:
            for ip in ips:
                try:
                    conn.sock = socket.create_connection((str(ip), port), timeout=5)
                    break
                except OSError:
                    continue
            if not conn.sock:
                raise ConnectionError("Could not reach page")
            if tls:
                conn.sock = ssl.create_default_context().wrap_socket(conn.sock, server_hostname=host)
            target = quote(url.path or "/", safe="/%:@!$&'()*+,;=-._~")
            if url.query:
                target += "?" + quote(url.query, safe="/%?:@!$&'()*+,;=-._~")
            conn.request("GET", target, headers={
                "Host": url.netloc, "User-Agent": "Mozilla/5.0 (Macintosh) Xado/1.0",
                "Accept": "text/html,application/json", "Accept-Encoding": "identity",
            })
            response = conn.getresponse()
            if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                address = urljoin(address, response.getheader("Location"))
                continue
            if response.status != 200:
                return address, ""
            charset = response.headers.get_content_charset() or "utf-8"
            return address, response.read(MAX_BYTES).decode(charset, errors="replace")
        finally:
            conn.close()
    raise ValueError("Too many redirects")


class PageTitle(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = {}
        self.title = ""
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True
        if tag == "meta":
            fields = dict(attrs)
            name = (fields.get("property") or fields.get("name") or "").lower()
            content = (fields.get("content") or "").strip()
            if name in ("og:title", "twitter:title") and content:
                self.meta.setdefault(name, content)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, text):
        if self.in_title:
            self.title += text


def reddit(host):
    return host == "reddit.com" or host.endswith(".reddit.com")


def title_for(address, fetch=page):
    url = parse_url(address)
    title = ""
    final, html = address, ""
    try:
        final, html = fetch(address)
    except (OSError, ValueError, LookupError, http.client.HTTPException):
        pass
    resolved = urlsplit(final)
    if reddit(url.hostname) and reddit(resolved.hostname or ""):
        path = resolved.path.rstrip("/")
        try:
            endpoint = urlunsplit((resolved.scheme, resolved.netloc, path + ".json", "", ""))
            _, body = fetch(endpoint)
            title = json.loads(body)[0]["data"]["children"][0]["data"]["title"].strip()
        except (OSError, ValueError, LookupError, TypeError, AttributeError, http.client.HTTPException):
            pass
        pieces = path.split("/")
        if not title and "comments" in pieces:
            slug = pieces.index("comments") + 2
            if slug < len(pieces):
                title = pieces[slug].replace("_", " ").title()
    if not title:
        parser = PageTitle()
        try:
            parser.feed(html)
        except (ValueError, AssertionError):
            pass
        title = parser.meta.get("og:title") or parser.meta.get("twitter:title") or parser.title
    title = " ".join(title.split()).removesuffix(" | Slate Star Codex")
    return (title or url.netloc + url.path)[:1024]


def records(source, lines):
    # Distinguish intentional repeats while tolerating blank lines, file moves
    # and later edits to notes. No URLs or notes go in the progress file.
    counts = Counter()
    for number, line in enumerate(lines, 1):
        if not line.strip():
            continue
        parts = line.split("|", 2)
        date = parts[0].strip()
        url = parts[1].strip() if len(parts) > 1 else ""
        counts[date, url] += 1
        identity = json.dumps([source, date, url, counts[date, url]])
        record = hashlib.sha256(identity.encode()).hexdigest()
        yield number, record, date, url, parts[2] if len(parts) == 3 else ""


def send(record, item):
    deno = sys.argv[1] if len(sys.argv) > 1 else shutil.which("deno")
    result = subprocess.run([
        deno, "run", "--no-prompt", "--allow-read=../private/xado-capture.json",
        "--allow-net=" + HOST, "tools/send_capture.ts",
    ], cwd=WEB, input=json.dumps({"record": record, "item": item}).encode(),
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=35)
    if result.returncode == 2:
        raise ValueError("Capture too large")
    if result.returncode:
        raise ConnectionError("Capture upload not confirmed")


def scan(sources=SOURCES, state=STATE, upload=send, title=title_for):
    progress = json.loads(state.read_text())
    seen = set(progress["received"])
    warnings = []
    for source, path in sources.items():
        try:
            # Give Emacs and iCloud time to finish writing the last entry.
            if time.time() - path.stat().st_mtime < 15:
                continue
            lines = path.read_text(encoding="utf-8-sig").splitlines()
        except (OSError, UnicodeError):
            warnings.append(f"Cannot read {source} captures. Check file access.")
            continue
        for number, record, date, url, notes in records(source, lines):
            if record in seen:
                continue
            try:
                if datetime.date.fromisoformat(date).isoformat() != date:
                    raise ValueError("Invalid date")
                parse_url(url)
                item = {"date": date, "url": url, "notes": notes, "title": title(url)}
                upload(record, item)
            except ValueError:
                warnings.append(f"Check {source} line {number} for invalid or oversized data.")
                continue
            except (OSError, subprocess.SubprocessError):
                return warnings + [f"Upload pending at {source} line {number}. Will retry."]
            seen.add(record)
            progress["received"] = sorted(seen)
            atomic_write(state, json.dumps(progress, indent=2).encode())
    return warnings


def main():
    os.umask(0o077)
    with (DATA / ".capture.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        try:
            warnings = scan()
        except Exception as error:
            warnings = ["Capture paused. Check the source files and capture state (" +
                        type(error).__name__ + ")."]
        status = DATA / "capture_status.txt"
        message = "\n".join(warnings) if warnings else "Capture up to date."
        if not status.exists() or status.read_text() != message:
            atomic_write(status, message.encode())
        if warnings:
            sys.exit(1)


if __name__ == "__main__":
    main()
