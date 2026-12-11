"""Rebuild tracks.json from the mp3s in assets/audio:  python sync_tracks.py

Files are expected to be named "<track number> - <track name>.mp3".
Run this whenever you add, rename or replace an mp3. It fills in each
track's title, file path and a version fingerprint (so browsers never play
a stale cached mix) and leaves your `stage` and `note` edits alone.
"""
import hashlib
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
AUDIO = ROOT / "assets" / "audio"
MANIFEST = ROOT / "tracks.json"
NAME = re.compile(r"^\s*(\d+)\s*[-–_.]\s*(.+?)\s*$")


def main():
    if MANIFEST.exists():
        album = json.loads(MANIFEST.read_text(encoding="utf-8"))
    else:
        album = {"artist": "Makers", "title": "Ailments", "updated": "", "tracks": []}
    known = {t["number"]: t for t in album.get("tracks", [])}
    changed = False

    for path in sorted(AUDIO.glob("*.mp3")):
        match = NAME.match(path.stem)
        if not match:
            print(f"skipped (not '<number> - <name>.mp3'): {path.name}")
            continue
        number, title = int(match[1]), match[2]
        data = path.read_bytes()
        if not data:
            print(f"warning: {path.name} is empty (still copying?) - run again once it's there")
        fresh = {
            "title": title,
            "file": f"assets/audio/{path.name}",
            "version": hashlib.sha1(data).hexdigest()[:8],
        }
        track = known.setdefault(number, {"number": number, "stage": "todo", "note": ""})
        if any(track.get(k) != v for k, v in fresh.items()):
            changed = True
            print(f"updated: {number:02d} - {title}")
        track.update(fresh)

    album["tracks"] = [
        {k: t.get(k, "") for k in ("number", "title", "file", "version", "stage", "note")}
        for _, t in sorted(known.items())
    ]
    if changed:
        album["updated"] = date.today().isoformat()
    MANIFEST.write_text(json.dumps(album, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(album['tracks'])} track(s) in tracks.json" + ("" if changed else " (no changes)"))


if __name__ == "__main__":
    sys.exit(main())
