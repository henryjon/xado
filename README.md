# xado card browser

All four home screen views work offline. Browse and Tree open the same read-only card details.

- **Browse** lists every card by title and creation date, newest first. Use **Search titles** or tap **Created** to change the date order.
- **Tree** starts inside `xado`. Purple folders with a branching symbol start their own Priority tournament. Other folders are gold. Folders are sorted by name and their counts include all cards in nested decks. Blue card icons mark cards stored directly in the open deck. **Search this deck** filters the visible folder names and card titles. Use the path above the list to jump to a parent deck or **Home**.
- **Touches** lists recorded touches, including those for cards that have since been removed. Tap a row for the note ID, source and exact time.
- **Comparisons** shows who rated higher or whether the pair drew. Filter by field or choose **Current model** or **Archived**. Tap a row for both note IDs, the original timestamp, the touch ages used at the time and any earlier rating details.

Both histories start with the newest event. Tap **Date** to reverse the order. Search by title or note ID. More rows load as you scroll.

Tap a card to see its original fields, deck, tags, IDs, review records and fitted continuous parameters. The back button above its title returns to the same list, search and scroll position.

## Import private history once

Publishing the app makes the new screens available. Each device can immediately show the touches already saved with its cards. The complete history lives in a separate private file on the Mac.

1. After the updated app has deployed, reopen the installed Mac app online and wait for **Last synced** if linked. Make sure **Touches** and **Comparisons** appear on the home screen.
2. Open **Comparisons → Import history from this device**. You can also use the database icon → **Backups & local storage → Import history**.
3. In the Mac file picker press **Command-Shift-G**, enter `~/Documents/xado/private/xado-history.json`, press Return and choose **Open**. Confirm the merge. This keeps the current cards, folder settings and individual Recurring flags. Importing the same history twice keeps one copy of each event.
4. Check the counts under the database icon and wait for **Last synced**. On the linked iPhone, reopen the installed app online and tap **Sync now** if needed. Compare both counts. After **Ready offline**, disconnect from the network and check both histories again following a restart.

The file contains plain personal data. Keep it outside Git and the web server. Linked devices share the history through the same encrypted sync as the cards. Only a matching library ID and profile can import this file. **Import cards** restores an entire library and can replace edits.

To refresh only the history from the original sources, run the following on the Mac and repeat the merge above.

```sh
python3 "$HOME/Documents/xado/web/tools/export_history.py"
```

The exporter combines Anki reviews with the profile’s local and iCloud Pythonista touch logs, matching note ID and millisecond time. It reads the profile’s comparison logs and keeps both participants, result, field, timestamp and days since touch. Saved titles and original rating details survive when available. Other titles come from the fitted model or the current note. **N/A** means the comparison did not use a touch age.

The current comparison logs take precedence. Matching rows from older logs add original titles and ratings. Events found only in older logs or snapshots, including retired fields and removed comparisons, appear as **Archived**. They stay outside the current models. The importer distinguishes different pairs compared in the same second.

## Recurring cards and folders

Open a card or expand **All folder details** in Tree to see **Recurring**. The app converts the standalone `rec` tag to a boolean `recurring` field and removes that tag. A card or folder with the tag gets **Yes**. The rest get **No**. The individual setting is preserved when a Priority tournament temporarily makes everyone recurring.

Existing devices, earlier backups and older synced copies upgrade automatically. The setting survives later syncs and backup restores without needing the original tag.

## Folder metadata

Open **Tree** to see the current folder’s title, notes, tags and continuous scores above its contents. Expand **All folder details** for the full fields, original IDs, touches, reviews, scheduling history and fitted parameters. Folders without a representative remain accessible. Folder counts include ordinary cards in subfolders.

When you reopen the updated app, it automatically moves each unique `REP` card’s metadata into its deck. This also happens when restoring an older backup or downloading an older synced copy. There’s no need to reimport. The REP entries disappear from Browse, Tree and the active card and note tables. The original note IDs on the folders keep inherited scores linked to the right history. The Anki collection and original export are unchanged.

If sync is enabled, open the updated app on both devices. The migration syncs automatically. Older versions cannot read the new format. If two REP cards point to the same folder, xado stops the conversion before replacing any local data.

### Folder parameters

Open a subfolder in **Tree**. Turn on **One Frog**, **One Capacity** or **One Mint** to give the folder a single score for that field. All cards below it share the score. Each switch is independent. **Branch** controls Priority.

| Branch | How Priority works |
| --- | --- |
| **False** | The contents compete directly in the parent tournament. The folder has no Priority of its own. |
| **One** | The folder competes as one entry. All descendants share its Priority. |
| **Recursive** | The folder competes as one entry in its parent tournament and runs a separate tournament for its contents. |

The root `xado` always hosts the top tournament. Its settings are fixed. **One** takes precedence over subfolders for the same field. Subfolder choices stay saved and take effect again when the parent stops sharing. The purple icon and heading mark active Priority tournaments, so a Recursive subfolder under **One** stays gold.

On upgrade, xado uses each folder's local N/A settings to initialise the switches. A folder with its own Priority starts at **Recursive** if it had `rec::Priority` or `allrec::Priority`, otherwise **One**. A folder without its own Priority starts at **False**. Subsequent edits use the saved Branch setting. The original `rec::Priority` stays in the import history and is hidden from the tag list. The app converts `allrec::Priority` to two independent switches and removes that folder tag. Both start on for previously tagged folders. Existing Branch and One choices survive the upgrade.

**Recursive** folders offer two extra switches. Switching away from Recursive hides them and suspends their effect. Their settings return when the tournament runs again.

- **All recurring** treats every participant in this Priority tournament as recurring, including any subfolder competing as one entry. A nested tournament controls its own participants. Turning this off restores each participant's individual choice.
- **Share decay** gives recurring participants a common decay shape while preserving their individual total weights. It has no effect on constant participants. The imported shared curves already follow the Python model. When grouping previously independent curves, xado averages their zero-sum offsets and limits the common shape to keep all weights nonnegative. This is a preview using existing fits. The original fits remain available in details.

Changes save immediately on the device, including offline, and sync automatically when connected. **All folder details** and card details show the current source and Priority tournament. Changing a switch reuses existing fitted scores. A newly selected source without a fit, or a newly recurring participant with no fitted decay weights, shows **Unrated** until a fit is available. The app preserves the imported history and does not retrain the model.

### When a rating is N/A

A field with no rating source shows **N/A**. A field with a source and no fitted score shows **Unrated**. For a folder marked **N/A locally**, the displayed score comes from a parent. Open **All folder details** to see which one.

Xado removes `na::<field>` tags for configured fields during import and upgrade. The rating’s empty source already records N/A. If the rating has a source, `localNA: true` preserves the folder’s own setting alongside that source. Other tags remain unchanged. The Anki exporter reads the original tags to calculate inheritance before converting the result.

## Connect the Mac and iPhone

Use the installed apps for [xado.hjgiles001.workers.dev](https://xado.hjgiles001.workers.dev/). Start with the Mac app that already shows your cards. Leave that app installed and keep the original backup. A Safari tab or a localhost preview can have separate storage.

1. **Publish the update once.** Run the following in Terminal, then wait for Cloudflare’s **xado** deployment to succeed.

   ```sh
   git -C "$HOME/Documents/xado/web" push origin main
   ```

2. **Mac.** Reopen xado online. Click the database icon in the top right. If you still see **Local data** instead of **Data & sync**, give it a moment to update and reopen it. Check the card count. Copy the private key with this command.

   ```sh
   pbcopy < "$HOME/Documents/xado/private/xado-sync-key.txt"
   ```

   Paste it into **Private sync** and click **Enable sync**. Wait for **Last synced**. This sends the first encrypted copy to your Cloudflare Worker.
3. **iPhone.** Open xado from the Home Screen while online and tap **Browse → Sync from another device**. On the Mac click **Copy sync key**. Immediately paste into the iPhone key field using [Apple Universal Clipboard](https://support.apple.com/en-us/102430) and tap **Enable sync**. If clipboard sharing is unavailable, transfer the key privately to your own phone, for example by AirDrop. A phone that already has cards can use the database icon instead.
4. **Verify.** Compare **Cards here** on both devices. Tap **Done** and open a familiar card in **Browse**. Wait for **Ready offline**. Quit xado, turn off all network connections including Wi-Fi, restart the device and open xado from its icon. Check the same card and its details. Reconnect and tap **Sync now** to check the timestamp.

Keep the key file private and save a recovery copy in a password manager. Anyone with this key can read and replace the synced library. Paste it only in your own trusted xado app. A connected device remembers the key in IndexedDB and can copy it again. The app cannot recover a lost key from the server.

### How changes move

After setup, xado checks on launch, on returning to the foreground, when reconnecting and every minute while visible. A new file import is saved locally first, then syncs automatically. The other device can be off at the time. Open it online later to catch up. A device with no cards only downloads. **Sync now** checks immediately. The database icon has an amber outline if sync needs attention.

Xado syncs the entire library when it changes. If both devices make independent edits before syncing, sync pauses. Save a backup on each device and check your settings on both. Folder edits can leave the card count and snapshot date identical. Choose **Use synced copy** to replace this device’s data or **Keep this device’s copy** to replace the shared version. The app checks for newer changes before either choice. It will refuse to replace a different library ID.

## Local data and backups

Open the database icon → **Backups & local storage**. **Save backup** exports a plain JSON file with the cards, folder metadata, switch settings, touches and comparisons. It excludes the sync key. Keep backups private and separate from the key. **Import cards** restores a backup. Importing an older backup or a new Anki export replaces your current folder settings. A replacement requires confirmation and syncs to other linked devices. To view a backup separately, disconnect that device first.

**Disconnect this device** clears the saved key and stops sync here. **Remove local copy** also erases this device’s cards. Both leave the encrypted server copy and other devices alone. Disconnecting does not revoke other copies of the key. The server holds the latest snapshot, so keep independent backups.

**Ready offline** checks the installed app files. **Persistent** means the browser granted additional storage protection. **Best effort** means the browser can reclaim space. Clearing website data can erase the local copy. Anyone with access to the unlocked app can see local data. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

### First import or local-only use

If the Mac already has your cards, skip this step. Otherwise, run `open -R "$HOME/Documents/xado/private/xado-cards.json"` in Terminal, then select **Browse → Import cards** in the installed Mac app. In the file chooser, **Command-Shift-G** lets you enter `~/Documents/xado/private/`. If the only copy is in a local preview, use **Save backup** there first and import it into the hosted app. You can keep using xado offline without enabling sync.

## Refresh the snapshot from Anki

The initial snapshot has already been created. To take a newer one on this Mac, close Anki and run

```sh
python3 "$HOME/Documents/xado/web/tools/export_anki.py"
```

This reads the local **User 1** collection and Xado’s model files. It does not contact AnkiWeb or run an Anki audit. The Python exporter needs the adjacent `anki_implementation` directory and Deno. It uses the same local conversion as the app to write the latest backup format. It copies the SQLite collection and any write-ahead log into a temporary directory before reading them. The export includes all cards in the exact `xado` deck and descendants, retaining deck paths, empty decks and all queue states. It preserves the original fields and metadata even when the screen displays a plain-text copy of an HTML title or note. Card creation uses the Anki card ID’s millisecond timestamp. The note’s creation time is shown separately.

The exporter uses the existing tournament layout and format-18 per-note model states, including decay weights, covariance, original scores, source note IDs and timestamps. Full exports include the same touch and comparison history as the separate history file. Inherited scores use the representative’s touch age. An untouched note uses seven days. An inapplicable parameter is **N/A**, and a missing fit is **Unrated**. The full cross-card training matrix and media binaries are outside this card browser.

Each export atomically replaces `private/xado-cards.json`. Keep `private/user_1.id` with it so later exports retain the same library ID. The private directory sits outside the Git repository, web build and service worker cache. If you need an older snapshot, copy it before regenerating. Import the new snapshot on one connected device.

## Sync design

IndexedDB version 7 uses the `xado-cards-v6` backup format. The `touches` and `comparisons` stores retain history independently of live card IDs. Each deck stores its switches in `parameters.one` and its Priority options in `parameters.branch`, `parameters.allRecurring` and `parameters.shareDecay`. Each note and folder's metadata includes `recurring`. The database keeps the `info`, `cards`, `notes`, `decks` and `states` stores. The separate `sync` store holds the key, pending status, revision and a local write stamp. Each edit, import or download commits the data and its checkpoint together. A stale window cannot overwrite a newer local transaction.

This deployment serves one private library. The browser uses [HKDF](https://developer.mozilla.org/en-US/docs/Web/API/HkdfParams) to derive separate authentication and encryption keys from a 192-bit random secret. It compresses the library and [encrypts it with AES-GCM](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/encrypt), using a fresh 12-byte nonce and authenticating the revision. The Worker checks a bearer token against its one-way SHA-256 verifier. The raw secret, token and card contents stay out of Git and the app bundle. The Worker receives the token, ciphertext, size and revision. Trust the code deployed to this origin and protect the accounts that can change it.

The Worker routes `/api/sync` to one [SQLite-backed Durable Object](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) configured by `wrangler.jsonc`. Deployment supplies the binding and migration. The server only accepts writes based on the current revision. Unchanged reads return no payload. The app limit is 4 MiB per encrypted snapshot. The service worker only caches app assets.

The Mac key is already provisioned. To verify that it matches the configured verifier, run this in `web/` with Deno installed.

```sh
deno run --allow-read=../private,wrangler.jsonc --allow-write=../private,wrangler.jsonc tools/provision_sync.ts
```

The tool generates a key only for a fresh deployment with a blank verifier and no key file. Changing the verifier selects a different server library. Keep the existing configuration across releases.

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

Cloudflare watches `main`. In [Workers & Pages](https://dash.cloudflare.com/), select **xado → Settings → Build**. Use the repository root, leave the separate build command blank and keep the deploy command set to `npx wrangler deploy`. The [Wrangler custom build](https://developers.cloudflare.com/workers/wrangler/custom-builds/) in `wrangler.jsonc` runs `npx --yes deno@2.9.2 task test`. This compiles the TypeScript, generates the service worker and runs the tests before Wrangler publishes the Worker and `dist/` assets.

Check the deployment log for the test results and an assets path ending in `/dist`. Publishing `src/` directly leaves out `app.js`, `storage.js` and the service worker's cache configuration. Keep the checked-in Wrangler configuration if Cloudflare offers an auto-generated change pointing to `src`.

## Optional local Mac preview

For development, run `deno task build` in `~/Documents/xado/web` to generate `dist`. To serve an existing build from any directory, run the following in Terminal.

```sh
python3 -m http.server 8787 --bind 127.0.0.1 --directory "$HOME/Documents/xado/web/dist"
```

Leave Terminal open and visit [http://127.0.0.1:8787/](http://127.0.0.1:8787/). Wait for **Ready offline** on the card screen. Press **Control-C** in Terminal to stop the server, then revisit the same address in the same browser to check offline access. The local preview has a separate database and the Python server cannot run the sync endpoint. Use the hosted app to test sync.

### If the page returns 404

Python resolves `--directory` relative to the folder where you started it. From `~/Documents/xado`, the correct relative path is `web/dist`. From `~/Documents/xado/web`, it is `dist`. Stop the old server with **Control-C** and use the full command above to avoid this ambiguity. For an **Address already in use** error, check whether another Terminal window is running the server.

## Development

The browser app in `src/` uses TypeScript, CSS, local SVG and PNG assets, and a service worker. The sync endpoint lives in `worker/index.js`. The Deno build has no third-party packages. From this directory on the Mac, run

- `deno task start` to type-check, build and serve the local preview.
- `deno task test` to rebuild and test offline caching, backup validation, the IndexedDB upgrade, tournament settings, history imports and filtering, encrypted transfers, conflicts and retries against in-memory SQLite. Run the device checklist as well.

The build hashes the app files into the service worker revision. Installed copies check for updates on launch, returning to the foreground and reconnecting. A complete download activates automatically. A failed update leaves the previous version usable.
