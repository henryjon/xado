# xado

All home screen actions work offline after installation. Changes save on this device first.

- **Add** opens a new card with **inbox** selected. Type a title and press Enter or tap **Save**. Choose another folder or expand **More details** to add notes, a URL or other fields. If the top-level **inbox** folder is missing, xado creates it when you save a card there.
- **Contract** draws tasks from your Priority tournaments.
- **Rate** ranks tournaments by uncertainty, runs A/B comparisons and refits a model after each answer.
- **Browse** lists every card by title and creation date, newest first. Use **Search titles** or tap **Created** to change the date order.
- **Tree** opens directly onto your folders and any cards with no folder. Purple folders start their own Priority tournament. Other folders are gold. Counts include all cards in nested folders. Blue icons mark cards in the current folder. Search filters the visible folders and cards. Use the path above the list to return to a parent folder, **Tree** or **Home**.
- **Data** opens **Tournament tables**, **Comparisons** and **Touches**.
- **Settings** opens separate screens for **Requirements** and **Contract presets**.

Tap a card to see its fields, deck, tags, Note ID and fitted continuous parameters. The creation date comes from the Note ID. The back button above its title returns to the same list, search and scroll position.

## Data

Tap **Data** on the home screen. Use **Data** above any of these views to return to the menu. The database icon in the header still opens **Data & sync** for backups and device sync.

- **Tournament tables** shows each entry’s scores and the natural log of its overall sampling probability for each preset. Folder probabilities include all eligible descendants. Choose a tournament or export all tables to one CSV. If you just left Contract, the tables use its temporary filters and sort by the selected preset. **Reset table view** clears those choices. They also clear when the library changes or you restart xado.
- **Comparisons** shows who rated higher or whether the pair drew. Filter by field or choose **Current model** or **Archived**. Tap a row for both note IDs, the original timestamp, the touch ages used at the time and any earlier rating details.
- **Touches** lists recorded touches, including those for cards that have since been removed. Tap a row for the note ID, source and exact time.

Both histories start with the newest event. Tap **Date** to reverse the order. Search by title or note ID. More rows load as you scroll.

## Settings

Tap the gear on the home screen. Use **Settings** above either screen to return to the two buttons.

- **Requirements** lists each rule, how it matches and which other requirements it satisfies. Open the match count to see the cards and folders. Choose **New requirement** or **Edit** to change the rules. Enter one folder path per line, such as `inbox` or `work::projects`. Each path includes its subfolders.
- **Contract presets** lists the sampling presets. Choose **New preset** or **Edit** to set target entropy in bits, availability and optional limits based on reference cards or folders.

Settings are part of your library. Changes work offline and sync with linked devices. The one-time settings importer has been retired. To recover settings, sync from a device that has them or restore a complete backup that includes them. Keep backups, tournament exports and your sync key private.

## Contract

Choose a preset to draw up to two distinct cards. Each row gives the eligible count, beta and achieved entropy. Smaller entropy targets concentrate draws on higher Priority cards. The sampler applies the deck hierarchy recursively, then excludes the first card and solves for beta again for the second draw. Equal scores or very few eligible cards can put the target out of reach.

- **Availability** shows the current state of each requirement. Unknown requirements can still appear. Mark a requirement unavailable to exclude its matches. Auto uses the device, local working hours, preset and implied requirements.
- **Check location** asks the device for a position and checks whether it is within 1 km of any saved home. The app keeps only the decision for this session. The home coordinates loaded with your settings are private library data. Set availability manually if location is unavailable.
- **Choose A** or **Choose B** saves a touch and tries to copy the card URL. On **Touch saved**, tap **Go to item** to open the chosen card’s details in Browse, or **New contract** to draw again.
- **Backdate or lock** can log a previous touch or temporarily exclude a card or folder. Use durations such as `30m`, `2h`, `1d`, `1w`, `1n` (30 days) or `1y`. Open **Temporary lockouts** to unlock early.
- **Excuses** can reject a requirement or set a strict upper limit on a score. Applying a limit to both candidates uses the lower score. While Contract is open, each preset keeps its choices until you choose a card or a choice becomes ineligible. **Reset session** clears temporary filters. Timed lockouts survive closing and sync to linked devices.
- **Live cards** and **Touched in the last 48 hours** remain available below the draw. Open **Data → Tournament tables** for sampling probabilities across presets.

## Rate

Open **Rate** to rank all field and tournament combinations with at least two participants. Each active recursive Priority tournament has its own row. **Start highest** picks the first row, as in Python. You can also tap any row to start that tournament. All questions in the session stay within it, including after skipping, editing or continuing a round.

The score is total parameter variance divided by `n^power`, where `n` is the number of fitted parameters used by the tournament. The count includes the field's draw parameter, independent baseline and decay parameters, and each shared shape or deck pool once. The exponent starts at 1 on 3 November 2026 and decreases by 0.005 per local calendar day until it reaches zero. Higher scores mean more uncertainty. Opening the list computes the rankings offline without changing your library.

Answer the field's question using **Choose A**, **Choose B** or **Draw**. Assume the hypothetical touch ages displayed for recurring participants. A choice indicates higher Priority, or a lower value for Frog, Capacity and Mint. **Comparisons** records which participant rated higher. **Skip** excludes the question for this session without recording an answer.

After every answer a local worker refits the full field using its comparison history. End the session to see the new ranking. The answer and fitted parameters are committed together. A failed fit leaves the library unchanged. Open **Last answer saved** to check score changes, fitted probabilities and uncertainty at the same touch ages. Continue after five answers or end the session whenever you like.

Open **Tournament tables and model fits** and select a field for ranks, means and standard deviations at touch age zero. **Refit all fields** rebuilds every model without adding comparisons. The model uses the Python tournament constraints, five decay scales, sharing rules and draw parameter. The web version estimates information gain from the joint distribution of the score difference and draw logit, then refines the touch ages on a log scale. It can choose different pairs and ages from Python's Sobol sampling and Powell search.

## Card and folder editing

Use **New card** in Browse or Tree. Choose **No folder** to put a card directly in Tree. Use **New folder** at the top level or inside an existing folder. Open **Edit card** from a card, or **Edit** during Contract or Rate, to change the title, notes, URL, domain, tags, recurring flag, suspension, ShowAfter or destination folder. Dates without times use local midnight. **Touch now** logs a touch directly.

To delete a folder, open it in **Tree** and choose **Edit folder → Delete folder**. Check the folder path and the total numbers of cards and subfolders before confirming. Deletion includes everything nested inside, even if a search hides some rows.

Deleting a card or folder keeps past touches and comparisons for history and model fitting. The confirmation lists any affected Contract presets and requirements. Replace missing references in **Settings → Contract presets** and review folder paths in **Settings → Requirements**.

Deletions sync to linked devices. There is no undo. You can save a backup first using the database icon. Restoring a backup replaces the whole library.

## Private history

Touches and comparisons are part of the local library. Linked devices share them through encrypted sync. Check both counts using the database icon. To set up a new device, use **Sync from another device**.

The original migration combined Anki reviews with the profile’s Pythonista touch logs, matching note ID and millisecond time. Each comparison keeps both participants, the result, field, timestamp and days since touch. **N/A** means the comparison did not use a touch age. Events found only in older logs or snapshots, including retired fields and removed comparisons, appear as **Archived** and stay outside the current models.

## Recurring cards and folders

Use the **Recurring** switch in card details or beside the folder title in **Tree**. Folders offer this switch only when **Branch** is **Uniform** or **Recursive**. Setting **Branch** to **False** hides the switch and preserves your choice for later. The switch saves immediately and syncs with the library. When the change affects a participant’s Priority model, xado refits Priority. The same switch in the editor takes effect when you choose **Save**.

The switch shows the individual preference, originally set from the standalone `rec` tag. If **All recurring** is active for the tournament, everyone in it stays recurring until that option is turned off. You can still change each participant’s saved preference. A folder’s own **Recurring** switch applies to its entry in the parent tournament. **All recurring** controls the participants inside the folder.

Existing devices and older synced copies upgrade automatically. The setting survives later syncs and backup restores without needing the original tag.

## Folder metadata

Open a folder in **Tree** to see its title, notes, tags and continuous scores above its contents. Expand **All folder details** for the full fields, IDs, last touch and fitted parameters. The top level has no name, metadata panel or folder settings. The app keeps the original path keys in backups and synced records so existing rules, history and fitted scores continue to work.

Backups retain legacy note types, scheduling details and reviews. The detail screens hide those fields. Folders without a representative remain accessible.

When you reopen the updated app, it automatically moves each unique `REP` card’s metadata into its deck. This also happens when downloading an older synced copy. The REP entries disappear from Browse, Tree and the active notes table. The original note IDs on the folders keep inherited scores linked to the right history. The Anki collection and original export are unchanged.

If sync is enabled, open the updated app on both devices. The migration syncs automatically. Older versions cannot read the new format. If two REP cards point to the same folder, xado stops the conversion before replacing any local data.

### Folder parameters

Open a subfolder in **Tree**. Turn on **One Frog**, **One Capacity** or **One Mint** to show that score in the folder summary and **All folder details**. All cards below it share the score. Each switch is independent. **Priority** appears when **Branch** is **Uniform** or **Recursive**.

| Branch | How Priority works |
| --- | --- |
| **False** | The contents compete directly in the parent tournament. The folder has no Priority of its own. |
| **Uniform** | The folder competes as one entry. All descendants share its Priority. |
| **Recursive** | The folder competes as one entry in its parent tournament and runs a separate tournament for its contents. |

**Overall** identifies the top tournament in Rate and tournament tables. **Uniform** overrides nested Priority settings. The One switches do the same for their respective fields. Subfolder choices stay saved and take effect again when the parent stops sharing. The purple icon and heading mark active Priority tournaments, so a Recursive subfolder under **Uniform** stays gold.

On upgrade, xado uses each folder's local N/A settings to initialise the switches. A folder with its own Priority starts at **Recursive** if it had `rec::Priority` or `allrec::Priority`, otherwise **Uniform**. A folder without its own Priority starts at **False**. Subsequent edits use the saved Branch setting. The original `rec::Priority` stays in the folder metadata and is hidden from the tag list. The app converts `allrec::Priority` to two independent switches and removes that folder tag. Both start on for previously tagged folders. Existing Branch and One switch choices survive the upgrade.

**Recursive** folders offer two extra switches. Switching away from Recursive hides them and suspends their effect. Their settings return when the tournament runs again.

- **All recurring** treats every participant in this Priority tournament as recurring, including any subfolder competing as one entry. A nested tournament controls its own participants. Turning this off restores each participant's individual choice.
- **Share decay** gives recurring participants a common decay shape while preserving their individual total weights. It has no effect on constant participants. The imported shared curves already follow the Python model. Without saved settings, xado previews this option using any existing fitted curves.

Changes save immediately on the device, including offline, and sync automatically when connected. **All folder details** and card details show the current source and Priority tournament. In a library with saved settings, changing a switch refits the affected field. Moving, adding or deleting a card refits all fields. Sources with no fit appear as **Unrated**. Use **Refit all fields** in Rate to rebuild the models.

### When a rating is N/A

A field with no rating source shows **N/A**. A field with a source and no fitted score shows **Unrated**. If a parent supplies a score for an enabled folder parameter, the summary marks it **Inherited**. Open **All folder details** to see which parent supplies it.

Xado removes `na::<field>` tags for configured fields when upgrading older libraries. The rating’s empty source already records N/A. If the rating has a source, `localNA: true` preserves the folder’s own setting alongside that source. Other tags remain unchanged.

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
4. **Verify.** Compare the card, touch and comparison counts on both devices. Tap **Done** and open a familiar card in **Browse**. Wait for **Ready offline**. Quit xado, turn off all network connections including Wi-Fi, restart the device and open xado from its icon. Check the same card and its details. Reconnect and tap **Sync now** to check the timestamp.

Keep the key file private and save a recovery copy in a password manager. Anyone with this key can read and replace the synced library. Paste it only in your own trusted xado app. A connected device remembers the key in IndexedDB and can copy it again. The app cannot recover a lost key from the server.

### How changes move

After setup, xado checks on launch, on returning to the foreground, when reconnecting and every minute while visible. Edits and backup restores save locally first, then sync automatically. The other device can be off at the time. Open it online later to catch up. A device with no cards only downloads. **Sync now** checks immediately. The database icon has an amber outline if sync needs attention.

Xado syncs the entire library when it changes. If both devices make independent edits before syncing, sync pauses. Save a backup on each device and check your settings on both. Folder edits can leave the card count and snapshot date identical. Choose **Use synced copy** to replace this device’s data or **Keep this device’s copy** to replace the shared version. The app checks for newer changes before either choice. It will refuse to replace a different library ID.

## Local data and backups

Open the database icon → **Backups & local storage**. **Save backup** exports a plain JSON file with the cards, folder metadata, switch settings, touches, comparisons, fitted scores, private requirements, home coordinates and timed lockouts. It excludes the sync key. Keep backups private and separate from the key.

**Restore backup** accepts complete backups in `xado-cards-v8`, `xado-cards-v7` and `xado-cards-v6` format with both history tables. Check the card, touch and comparison counts before confirming. Restoring replaces the entire library, including folder settings, and syncs to linked devices. A v6 backup predates private settings. Restoring it will remove the current requirements, presets and home locations. Choose a v7 or v8 backup that includes your settings to recover them. To view a backup separately, disconnect that device first.

The one-time migration from Anki and Pythonista is complete. Standalone card files and history files are retired. Earlier installed libraries and synced copies still upgrade automatically. Save a fresh backup from the updated app for recovery.

**Disconnect this device** clears the saved key and stops sync here. **Remove local copy** also erases this device’s cards and history. Both leave the encrypted server copy and other devices alone. Disconnecting does not revoke other copies of the key. The server holds the latest snapshot, so keep independent backups.

**Ready offline** checks the installed app files. **Persistent** means the browser granted additional storage protection. **Best effort** means the browser can reclaim space. Clearing website data can erase the local copy. Anyone with access to the unlocked app can see local data. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Upgrading to one ID per task

The Note ID identifies each task in Browse, Tree, Contract, Rate, Requirements and history. Each task keeps its scheduling data and reviews together. If an old Anki note had multiple templates, it appears once and retains every schedule. The first unsuspended template determines the active folder. If all templates were suspended, the task stays suspended.

Before updating, let both devices sync and save a backup. After deploying, reopen xado online on both devices. The app upgrades each local database automatically and syncs the new format. Wait for **Last synced** and **Ready offline** on both before making edits. Earlier versions cannot read the new format. Old bookmarks whose number no longer matches a note open Browse.

## Sync design

IndexedDB version 9 uses the `xado-cards-v8` backup format. Rules, presets, lockouts, home coordinates, model summaries and retired participant metadata live alongside each library in `info`. The `touches` and `comparisons` stores reference Note IDs and retain history after deletion. Each deck stores its switches in `parameters.one` and its Priority options in `parameters.branch`, `parameters.allRecurring` and `parameters.shareDecay`. Each note and folder's metadata includes `recurring`. The database keeps the `info`, `notes`, `decks` and `states` stores. The separate `sync` store holds the key, pending status, revision and a local write stamp. Each edit, restore or download commits the data and its checkpoint together. A stale window cannot overwrite a newer local transaction.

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
- `deno task test` to rebuild and test offline caching, backup validation, the IndexedDB upgrade, tournament settings, private rule matching, Contract sampling, offline worker refits, edits, history preservation and filtering, encrypted transfers, conflicts and retries against in-memory SQLite. Run the device checklist as well.

The build hashes the app files into the service worker revision. Installed copies check for updates on launch, returning to the foreground and reconnecting. A complete download activates automatically. A failed update leaves the previous version usable.
