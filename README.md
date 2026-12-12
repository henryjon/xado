# xado card browser

This version is read-only. It displays the title and creation date of each card, newest first. Tap a row to see the original fields, deck, tags, card and note IDs, review records and fitted continuous parameters. **All cards** returns to the same position. Use **Search titles** or tap **Created** to change the order.

## Import your cards once on each device

1. After updating, open xado from the Dock or Home Screen. Use the installed app for the import. Opening the site in a Safari tab can give you a separate database.
2. On your Mac, run `open -R "$HOME/Documents/xado/private/xado-cards.json"` to reveal the data file. In xado choose **Import cards** and select that file. In the file chooser, **Command-Shift-G** lets you enter `~/Documents/xado/private/`.
3. On your iPhone, use a private copy of the same file. If your Documents folder already syncs to iCloud Drive, find it in **Files → iCloud Drive → Documents → xado → private**. Otherwise transfer the file to your own phone by AirDrop and save it to Files. Open the Home Screen app, tap **Import cards** and select the file.
4. Wait for the list and **Ready offline**. Check the count on each device and open a card. Quit the app, go offline, restart the device, then reopen it and check that the card and its details are still there.

The file is a plain JSON backup containing personal information. Keep it private. The app reads it on your device and writes separate records into IndexedDB. You can test the import with the network disconnected once **Ready offline** appears. There is no card upload endpoint and no automatic data sync yet. Anyone who can open your unlocked app or read the file can see the data.

## Local data and backups

Tap the database icon or offline indicator to open **Local data**. **Save backup** exports a snapshot. **Import cards** also restores backups. A replacement requires confirmation, and all tables are replaced in one transaction. The app rejects a different library ID while your current library is present. **Remove local copy** clears only the current app’s library. Back up first.

**Ready offline** checks the installed app files. **Persistent** means the browser granted additional storage protection. **Best effort** means the browser can reclaim space. Clearing website data can erase the local copy. Keep a backup regardless of storage status. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Refresh the snapshot from Anki

The initial snapshot has already been created. To take a newer one on this Mac, close Anki and run

```sh
python3 "$HOME/Documents/xado/web/tools/export_anki.py"
```

This reads the local **User 1** collection and Xado’s model files. It does not contact AnkiWeb or run an Anki audit. The Python exporter needs the adjacent `anki_implementation` directory. It copies the SQLite collection and any write-ahead log into a temporary directory before reading them. The export includes all cards in the exact `xado` deck and descendants, retaining deck paths, empty decks and all queue states. It preserves the original fields and metadata even when the screen displays a plain-text copy of an HTML title or note. Card creation uses the Anki card ID’s millisecond timestamp. The note’s creation time is shown separately.

The exporter uses the existing tournament layout and format-18 per-note model states, including decay weights, covariance, original scores, source note IDs and timestamps. Touches combine linked Anki reviews and available Pythonista touch logs. Inherited scores use the representative’s touch age. An untouched note uses seven days. An inapplicable parameter is **N/A**, and a missing fit is **Unrated**. The full cross-card training matrix and media binaries are outside this card browser.

Each export atomically replaces `private/xado-cards.json`. Keep `private/user_1.id` with it so later exports retain the same library ID. The private directory sits outside the Git repository, web build and service worker cache. If you need an older snapshot, copy it before regenerating. Import a new snapshot on each device to update its copy.

## Design for future editing and sync

The IndexedDB stores are `info`, `cards`, `notes`, `decks` and `states`. Each card references its note and deck. Fitted states are keyed by field and note ID. The stable library ID identifies a dataset across devices. It is not a credential.

For a future editable version, save each local edit and a pending change together in an IndexedDB transaction. Give each change a unique ID and a base revision. On reconnect, an authenticated service can accept changes once, authorize ownership from the signed-in account, and send only changes since the device’s last acknowledged revision. Preserve deletions and conflicting edits until all clients can reconcile them. Keep that service and its private database separate from public code deployments. No remote database or account was provisioned for this version.

## Install on both devices

Open [xado.hjgiles001.workers.dev](https://xado.hjgiles001.workers.dev/) in Safari on each device while online. The hosted app works with the Mac’s local server stopped.

1. **Mac** — Use **File → Add to Dock → Add**. Launch xado from the Dock while online. [Apple’s Mac instructions](https://support.apple.com/en-us/104996)
2. **iPhone** — Open the same address in Safari. Tap **Share** (or **… → Share**) and **Add to Home Screen**. If needed, scroll to **Edit Actions** to enable that option. Turn on **Open as Web App** if shown. Tap **Add**. Open xado from its Home Screen icon while online. [Apple’s iPhone instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)
3. Wait for **Ready offline** inside each installed app. A Safari tab can have its own storage. Use the installed icons for all subsequent tests. You can close Safari and shut down the Mac without affecting the phone.

## Publish to henryjon/xado

The Git repository starts in `~/Documents/xado/web`. Its remote `origin` points to [henryjon/xado](https://github.com/henryjon/xado). The sibling Anki project is outside this repository. Git ignores the generated `dist/` and ZIP. Local edits stay on this Mac until committed and pushed.

### Cloudflare Workers

The production Worker is [xado](https://xado.hjgiles001.workers.dev/). To release a local commit, run the following on this Mac with the GitHub CLI signed in as `henryjon`.

```sh
git -C "$HOME/Documents/xado/web" push origin main
```

Cloudflare watches `main`. In [Workers & Pages](https://dash.cloudflare.com/), select **xado → Settings → Build**. Use the repository root, leave the separate build command blank and keep the deploy command set to `npx wrangler deploy`. The [Wrangler custom build](https://developers.cloudflare.com/workers/wrangler/custom-builds/) in `wrangler.jsonc` runs `npx --yes deno@2.9.2 task test`. This compiles the TypeScript, generates the service worker and runs the tests before Wrangler publishes `dist/`.

Check the deployment log for the test results and an assets path ending in `/dist`. Publishing `src/` directly leaves out `app.js`, `storage.js` and the service worker's cache configuration. Keep the checked-in Wrangler configuration if Cloudflare offers an auto-generated change pointing to `src`.

## Optional local Mac preview

For development, run `deno task build` in `~/Documents/xado/web` to generate `dist`. To serve an existing build from any directory, run the following in Terminal.

```sh
python3 -m http.server 8787 --bind 127.0.0.1 --directory "$HOME/Documents/xado/web/dist"
```

Leave Terminal open and visit [http://127.0.0.1:8787/](http://127.0.0.1:8787/). Wait for **Ready offline** on the card screen. Tap the status to see the test ID. Press **Control-C** in Terminal to stop the server, then revisit the same address in the same browser to check offline access. The local preview has a separate database. Import your file there only if you want another copy.

### If the page returns 404

Python resolves `--directory` relative to the folder where you started it. From `~/Documents/xado`, the correct relative path is `web/dist`. From `~/Documents/xado/web`, it is `dist`. Stop the old server with **Control-C** and use the full command above to avoid this ambiguity. For an **Address already in use** error, check whether another Terminal window is running the server.

## Development

Edit `src/`. The welcome screen uses TypeScript, CSS, local SVG and PNG assets, and a service worker. The Deno build has no third-party packages. From this directory on the Mac, run

- `deno task start` to type-check, build and serve the local preview.
- `deno task test` to rebuild and exercise the generated worker with Deno Cache Storage, a simulated network and service worker events, plus backup validation. Run the device checklist as well.

The build hashes the app files into the service worker revision. Installed copies check for updates on launch, returning to the foreground and reconnecting. A complete download activates automatically. A failed update leaves the previous version usable. There is no task migration or cross-device data transfer yet.
