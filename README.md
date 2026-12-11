# ailments

Progress site for the *Ailments* EP remaster. Plain HTML, CSS and JavaScript: no build step, no dependencies.

## Updating tracks

1. Put the mp3s in `assets/audio/`, named `<track number> - <track name>.mp3` (for example `01 - Homebound.mp3`).
2. Run `python sync_tracks.py`. It rebuilds `tracks.json` from the filenames: track number, title, and a fingerprint of the file so browsers fetch a new mix instead of a cached one.
3. Optionally edit `stage` (`todo`, `wip`, `done`) and `note` for each track in `tracks.json`. The sync script keeps those.

Run the script again whenever an mp3 is added, renamed or replaced. Only tracks that have a file are listed.

## Running locally

It needs to be served over HTTP (ES modules and Web Audio don't work from `file://`). Use the included script rather than `python -m http.server`, which can't do the range requests that seeking relies on:

```
python serve.py
```

Then open <http://localhost:8000>.

## Deploying

Push to `main`. The workflow in `.github/workflows/deploy.yml` builds and publishes the site (one-time setup: Settings → Pages → Source → **GitHub Actions**).

Cache busting happens in that workflow:

- Code and `tracks.json` URLs get the commit hash (`?v=<hash>`), so every deploy is picked up.
- Each mp3 URL gets a fingerprint of that file's contents, so a replaced mix is fetched fresh while unchanged tracks stay cached. The workflow re-runs `sync_tracks.py`, so this works even if you forgot to run it.

`index.html` itself can't be versioned; GitHub Pages caches it for up to 10 minutes.

## Audio quality

The mp3s are served as-is and played by a plain `<audio>` element. Nothing sits in the playback path: no Web Audio routing, gain, EQ or re-encoding. The visualizer works from a separate copy of the track that it fetches and decodes itself (`analysis.js`), so each played track is downloaded twice.
