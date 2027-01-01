# xado

All home screen actions work offline after installation. Changes save on this device first. **Today’s score** above **Add** shows the total earned since local midnight to four decimal places. It sums the same full-precision values as today’s bar in Statistics.

On Home, open **Live cards** beside the orange dot. The count includes all outstanding claims. Rows are sorted by touch time, newest first. **Touched** shows the local date and 24-hour time. **Score** shows the saved value before the bounty multiplier. On narrow screens the folder path appears below the title. Tap the title to open the item, **Claim** to settle its bounty or **Lockout** to move it into the collapsed **Locked** section. You can still claim a locked item. It returns to the main list when the last applicable lockout expires if it is still Live.

- **Add** opens a new card with **inbox** selected and the Mint controls visible. Type a title and press Enter or tap **Save**. Choose another folder or expand **More details** to add notes, a URL or other fields. If the top-level **inbox** folder is missing, xado creates it when you save a card there.
- **Contract** draws tasks from your Priority tournaments.
- **Gaps** shows recurring cards and **One gap** folders by percentile, highest first. The heading shows how many rows in the current search have enough data to rank. Each grouped folder counts once. Tap **Percentile** to reverse the order or tap a row to see its details. The order and counts update every minute while the list is visible.
- **Rate** ranks tournaments by total variance, runs A/B comparisons and refits a model after each answer.
- **Tree** opens your folders and any cards with no folder. Purple folders start their own Priority tournament. Other folders are gold. Counts include all cards in nested folders. Blue icons mark cards in the current folder. Search filters the visible folders and cards. Use the path above the list to return to a parent folder, **Tree** or **Home**.
- **Browse** lists every card with its title, folder path and creation date, newest first. Top-level cards show **No folder**. Use **Search titles** to filter the list or tap **Created** to change the date order.
- **Data** opens **Priority table**, **Comparisons** and **Mint**.
- **Statistics** plots daily Score totals and a running total that starts at local midnight by default. Expand **Touches** below the charts for the full touch history.
- **Settings** opens separate screens for **Requirements**, **Contract**, **Parameters** and **Appearance**.

Tap a card to see its fields, folder, tags, Note ID and current Priority. The path above its title shows **Home → Tree** followed by the card’s folders, wherever you opened the card. Tap any folder in the path to see its full contents. Use your device’s Back gesture or browser Back to return to the previous screen. The creation date comes from the Note ID.

Tap the card title or a blue field label to edit it directly, then tap **Save**. Tap the **URL** label to edit the address. Tapping the link itself opens it separately. Use **Edit card** to change several fields together.

Tap **Folder** to move the card. The tree opens with its current folder selected. Tap the arrow beside a folder to expand or collapse it. Tap a name to select it, check the full path, then tap **Move card**. Choose **No folder** to move the card to the top level. **Cancel** leaves the card in place.

To move several cards together, tap **Select** in **Browse** or **Tree**. Tap a card to select or deselect it. **Select visible** and **Clear visible** apply only to the cards in the current list. Your selection follows you as you search, sort or open another folder in Tree.

Tap **Move deck**. Expand the selected card count to review all the titles and their current folders, including cards hidden by a search. Pick one destination folder and confirm the move for all selected cards. Cancelling the dialog keeps your selection. **Cancel** on the list exits selection mode.

A card is **Inactive** while it has a pending touch, sits inside a Live branch or has a direct or inherited lockout. Inactive titles appear in grey. The orange dot identifies the item with a pending touch. You can still open and edit inactive items. Requirements and preset limits affect individual Contract draws only.

Tap **Lockout** on a card or open a folder in **Tree** and tap **Lockout**. The current card or folder is selected by default. You can also choose a parent folder. A folder lockout excludes all its cards and subfolders from Contract and Rate, even with Branch off. Choose **Duration** to enter a period such as `2h`, or **Date & time** to pick a future end time. A lockout leaves the touch history unchanged.

All times use your device’s local time zone and a 24-hour clock. In **Claim**, **Edit touch** and **Lockout**, choose the date, hour (00–23) and minute (00–59). For example, select **00** and **00** for midnight.

Cards with a fitted Priority show their current **Score** to three decimal places. Live cards show the saved **Score at touch**. A very small Score may display as **0.000**. Calculations and saved touches keep full precision. The card page uses the card’s own root tournament entry for the actual Priority. Cards in a recursive folder use the outermost branch’s Priority. The baseline uses active cards and the entropy target in **Settings → Parameters → Score**.

**Time ago** and **Duration** use case-sensitive units. Enter `2m` for two months (60 days), `2M` for two minutes or `2S` for two seconds. Hours, days, weeks and years use `h`, `d`, `w` and `y`.

## Touches and claims

**First launch after the Live update.** Sync both devices before updating. Open the updated app on the Mac, let **Data & sync** reach **Last synced**, then open the updated app on the iPhone and let it sync. No import is needed. Xado automatically records one touch at conversion time for each formerly Live card that had no pending touch. The conversion uses the previous active pool for scoring and falls back to 1 if a Score cannot be calculated. Existing pending touches keep their times, notes and Scores. No points are awarded by the conversion.

**Touch now**, **Choose** and **Touch with note** save the Score immediately before the touch. The touch updates Priority and gaps right away. The item becomes **Live** and earns no points until claimed. You must resolve its pending touch before recording another one. In **Tree**, folders with an active **Uniform** or **Recursive** branch also offer **Touch now** and **Claim**. A folder touch uses its outermost branch’s Priority, updates only the folder’s own history and pauses draws and ratings through the branch until claimed.

To claim an **existing touch**, open **Home → Live cards**, expand **Locked** if needed and tap **Claim** in that row. Enter a factor from 0 to 1 or tap a percentage, optionally add a note and tap **Claim**. You can also claim the saved touch on the item itself. This keeps the original time and Score. A lockout remains in effect after you claim. If an older item has several outstanding touches, each has its own row and the item stays Live until the last is settled.

To record a **new touch** and claim it in one step, choose **Claim** on a card or eligible folder without a pending touch, or in Contract. Choose **Now**, **Time ago** for a duration such as `30M` or `2h`, or **Date & time** for a past local time. Choose a bounty, add an optional note and tap **Save touch**. For an earlier touch, a warning explains that xado uses the Score when you save and credits the time you entered. An existing pending touch always uses its saved Score.

**Points = saved Score × bounty.** For example, a Score of 4 and a bounty of 0.75 earn 3 points. **0%** keeps the Score and records zero points. **No bounty** leaves both Score and bounty blank and closes the claim. If you touch on Monday and claim on Tuesday, the points go to Monday. Scored touches from before midnight at the start of 19 December 2026 in Vienna count at 100% automatically unless explicitly claimed.

**View touches** and **Statistics → Touches** keep the original touch note and the claim note separate from each other and from the card’s **Notes**. Search either note, or expand the touch to read both notes, the original Score, bounty, claim time and earned points.

On a card or folder, open **View touches** and tap a row. **Edit touch** changes the local date and time, keeping both notes and moving any points to the corrected time. An unscored touch stays unscored. **Delete touch** asks for confirmation, then removes that touch, its notes and any points. Both changes update the relevant gaps and sync to your other devices.

Recurring cards show four statistics below **Last touch**. They use the same history as **View touches**, including pending and unscored touches. The newest observation is a Lindy estimate of the unfinished interval. For example, if the last touch was 3 days ago, xado includes a 6-day interval in the sample. This estimate updates as time passes. When you record the next touch, the actual completed interval replaces the estimate and a new interval begins at zero.

- **Avg gap** is the weighted mean of the current estimate and all completed intervals. Each interval has half the weight of the one six intervals more recent.
- **Gap std dev** measures how much those intervals vary. It is the square root of the weighted mean of their squared differences from **Avg gap**, using the same weights.
- **Gap** is the time since the last touch. In the example above, it shows **3 days**.
- **Z-score** is (**Gap** − **Avg gap**) divided by **Gap std dev**. A negative value means less time has passed than the estimated average.

The **Gaps** list converts each z-score to a standard normal percentile. A gap at the average shows **50.0%**, and one standard deviation above it shows **84.1%**. The list sorts by the unrounded z-score, which is still available in the item’s details.

The first touch starts the estimate. With fewer than two touches or no variation in the sample, the z-score is undefined. These rows show a dash and stay at the bottom in either sort order.

In **Tree**, turn on **One gap** to show one folder row in **Gaps** in place of its cards. Xado combines direct touches on that folder and its subfolders with touches on all their cards, including one-off cards. The folder gets one current estimate, measured from the latest touch anywhere in that combined timeline.

The outermost **One gap** folder covers its entire subtree. Subfolders show **N/A** and the name of the folder grouping them. Turning the parent switch off restores any inner groups. The switch leaves individual histories, recurrence and tournament scores unchanged.

**Active lockouts** appears automatically on a locked card or folder. It lists the item’s own lockout and those from its parent folders, with the latest expiry first. Choose **Edit** to change the end date and time or set a new duration starting when you save. Choose **Delete** to remove a lockout early. Changing a folder lockout affects every card in that folder and its subfolders. The item stays locked until all applicable lockouts have ended.

Choose **View touches** for that card’s touch times or **View comparisons** for every matchup it took part in, including archived results. **This item** marks its side of each comparison, even if the title has changed. Tap the item name above the history to return. Folders with metadata have the same buttons for their own history. For the whole library, use **Statistics → Touches** or **Data → Comparisons**.

## Data

Tap **Data** on the home screen. Use **Data** above any of these views to return to the menu. The database icon in the header still opens **Data & sync** for backups and device sync.

- **Priority table** lets you choose **Overall** or the tournament for a Recursive folder. Uniform folders appear once in their parent tournament. Tap any row to open that card or folder.
- **Mint** lists positive durations from shortest to longest, followed by items at **0 min**. A folder sharing Mint replaces all its descendants in this list. Live and locked items stay visible. Tap **−** or **+** to save the previous or next duration immediately. Tap the middle button to choose any duration, including **0 min**, then tap **Save**. Tap the title or folder path to open the item.
- **Comparisons** shows the result and the touch age used for each participant. **Just touched** means zero days and **Constant** means the question used no touch age. Choose **Current model** or **Archived**. Tap a row for the exact values in days, both note IDs, the original timestamp and any earlier rating details.

In the **Priority table**, each **ln P** column shows the natural log of the entry’s overall sampling probability for that preset. A folder’s probability is the sum for its eligible cards. **Export all as CSV** exports all Priority tournaments. If you just left Contract, the tables use its temporary filters and sort by the selected preset. **Reset table view** clears those choices. They also clear when the library changes or you restart xado.

To delete one comparison, open it in **Data → Comparisons** or an item’s **View comparisons** list. Tap **Delete comparison** and confirm. This removes the result from both participants’ histories and syncs the deletion. Deleting a current comparison marks Priority for a refresh the next time you open Rate. Archived comparisons have no effect on the model.

## Statistics

Open **Statistics** from Home. Hover, tap or drag on a chart to inspect a value. With a keyboard, focus a chart and use the arrow keys to move by a day, an hour or one scored touch, depending on the scale. **Home** and **End** jump to the beginning and end.

- **Cumulative Score** opens on **Today**, starting at local midnight. The horizontal dotted line marks today’s value on the **Daily Score** line of best fit. The label below the chart gives that value. Choose **2d** for the past 48 hours, **7d** for the past seven days or **1m** for one month back from now. If the previous month has no matching date, the range starts on its last day.
- **Clock** spaces touches by elapsed time. **Per touch** spaces scored touches equally and labels the axis with local times and dates. Both scales work with every period. The readout shows the selected total and the item that last increased it. You can inspect individual touches even when they share a timestamp.
- **Daily Score** shows today’s score by default. Select any bar to see the score earned on that local calendar day alone. Days with no scored touches show zero. The straight line is a least-squares fit to all 30 daily totals, including today’s total so far. The equation uses the first date as day 0. The intercept is the fitted Score on that date and the slope is the estimated change in Score per day.
- **Touches** starts collapsed below both charts. Tap it to see the full history, including unscored touches and touches on deleted cards. Tap a row for the note ID, source, exact time and full-precision **Score at touch** when available.

Both graphs count earned points at the touch time, including claims on deleted items. Pending touches and touches with **No bounty** leave the graphs unchanged. The charts work offline.

Both **Touches** and **Comparisons** start with the newest event. Tap **Date** to reverse the order. Search by title or note ID. More rows load as you scroll.

## Settings

Tap the gear on the home screen. Use **Settings** above each screen to return to the menu.

- **Requirements** lists each rule, how it matches and which other requirements it satisfies. Open the match count to see the cards and folders. Choose **New requirement** or **Edit** to change the rules. Use **Add folder to rule** to select a folder from the tree, or type one path per line, such as `inbox` or `work/projects`. Each path includes its subfolders. Use `/` by itself for all folders.
- **Contract** controls how you draw cards.
  - **Number of options** defaults to **1** for every preset. Enter a positive whole number and tap **Save**. Enter **2** to see the previous pair of choices. If fewer cards are eligible, you’ll see all of them.
  - **Presets** lists the sampling presets. Choose **New preset** or **Edit** to set target entropy in bits, requirement statuses and optional limits. Each requirement can be **Satisfied**, **Unsatisfied** or **Unknown**. An **Unknown** preset value leaves the status to automatic checks and other requirements.
  - Choose **Add limit → Mint**, pick **≤** or **≥** and select a duration. Combine **Mint ≥ 5 min** with **Mint ≤ 15 min** to include both endpoints. **0 min** counts as zero, so use **Mint ≥ 1 min** to exclude cards waiting for a duration. Priority limits use a reference card or folder.
- **Parameters** lets you save each setting separately.
  - **Rate** opens a folder with five settings.
    - **Round length → Ratings per round** defaults to 5 and accepts whole numbers of at least 1. A draw counts as one rating. Editing or skipping a pair does not count.
    - **Pair selection → Power (p)** defaults to **2**. Enter any finite number of at least 1, including decimals. At 1, Rate seeks the largest expected reduction in total variance. Higher powers give more weight to large improvements in individual ratings. Changing this setting affects the next pair search and leaves tournament rankings and the Home badge unchanged.
    - **Rate badge → Variance per card** defaults to **1**. A red dot appears on Home if an active participant is missing a fit, or if the total variance from the last fit exceeds this value multiplied by the sum of the **Cards** column. A competing folder counts once. You can enter zero or a positive decimal.
    - **Comparison half-life** defaults to **50 days**. Enter any positive number of days, including a decimal. Tap **Save**. The new half-life takes effect the next time you open **Rate**.
  - **Score** starts with a baseline entropy of **4 bits**. Enter any nonnegative number, including a decimal. Lower targets favour higher Priority cards. This setting leaves the draw presets unchanged.
- **Appearance** lets you choose **Light** or **Dark**. Light is the default. Your selection saves immediately and syncs to your other devices.

Settings are part of your library. Changes work offline and sync with linked devices. To recover settings, sync from a device that has them or restore a complete backup that includes them. Keep backups, tournament exports and your sync key private.

## Contract

Tap a preset row to draw the number of distinct cards set in **Settings → Contract → Number of options**. The table shows the eligible card count, beta, achieved entropy in bits and a highlighted **E[score]** column. Live cards are already chosen, so xado excludes them before computing probabilities. Smaller entropy targets concentrate draws on higher Priority cards. For each additional option, the sampler excludes the cards already drawn and solves for beta again across the remaining folder hierarchy. Equal scores or very few eligible cards can put the target out of reach.

The preset’s **E[score]** uses the expected root Priority across the full distribution for the first draw. It updates when you change session requirements or check your location. An empty pool shows **—**.

Each choice shows the card’s own **Score**, calculated the same way as on the card page. A card competing directly at the root uses its own Priority. A card under a branch uses the outermost branch’s Priority. A given card’s Score is independent of the number of options, other cards offered, preset and session filters.

`Card Score = exp(β_score × (card’s root Priority − baseline expected root Priority))`

- The baseline fits β_score to **Settings → Parameters → Score → Baseline entropy in bits** after excluding Live cards and applying card and folder lockouts. Requirements and other limits are ignored. With fewer than two cards in the baseline, the Score is 1.
- Tap **Choose** to record the card’s full-precision Score immediately before the touch. When several cards appear, the buttons read **Choose A**, **Choose B**, **Choose C** and so on. To add a note, tap **Touch with note** on that card and confirm. If a rating changes while you decide, **Touch saved** shows the Score at confirmation. Cancelling leaves the draw open and records nothing.
- **Satisfied requirements** and **Unsatisfied requirements** show the current decisions. Anything omitted is **Unknown**. Only unsatisfied requirements exclude matching cards or folders. Tap **Edit** to set a status for this session. Tap a selected status again to clear that choice, then tap **Apply**.
- Tap a requirement name on an offered card to mark it **Unsatisfied** for this session. Contract immediately replaces any options that need it and keeps the other eligible choices. Use **Edit** in the requirements summary to undo the change.
- **Check location** asks the device for a position and checks whether it is within 1 km of any saved home. The app keeps only the decision for this session. The home coordinates loaded with your settings are private library data. You can set the requirement status manually if the location check fails.
- Choosing a card makes it Live and tries to copy its URL. Tap **Go to item** to open its details.
- After a touch, **New contract** immediately draws again using the same preset, requirement choices, location check and limits. The chosen card is excluded until claimed.
- **Claim** records a touch now or at an earlier time, with an optional note and bounty. Choose **No bounty** to leave the Score blank.
- **Lockout** temporarily excludes the card or a parent folder from Contract. Choose **Date & time** for a specific local expiry or **Duration** for a period such as `15S`, `30M`, `2h`, `1d`, `1w`, `1m` (30 days) or `1y`.
- **Temporary lockouts** shows the number of active lockouts and the total number of distinct cards they cover. Expand it to see the newest lockouts first. Each row shows the card or folder, how many cards it covers, when the lockout was set and when it ends. A card covered by several rows counts once in the total. Editing the release time keeps the original set date. Older lockouts with no recorded set date show **Unknown** at the bottom. Tap **Unlock** to end a lockout early.
- The preset stays fixed for the session. If you lock out one card, xado keeps the other eligible options and immediately looks for a replacement. To start fresh, go to **Home → Contract**. This clears temporary filters and the last location check. Timed lockouts stay in effect.
- **Touched in the last 48 hours** expands below the draw to show each touch by title, folder and local time, newest first. Any recorded Score appears beside the touch time. Open **Data → Priority table** for sampling probabilities across presets.

## Rate

Only **Rate** fits Priority. Adding and editing cards, opening Home, syncing and using Contract never run a fit. Open **Rate** to fill missing parameters or apply pending changes. Wait for the tournament list. The updated fit saves locally and syncs as usual. You can leave without answering a comparison.

Home uses the last saved fit at the current touch ages. An unfitted active entry turns the Rate dot red even in a tournament of one. A Uniform folder supplies one Priority for its contents. Inactive items can wait until they become active. If a direct touch or preset uses an inactive item with no fit, settle its pending touch and let any lockout end before opening Rate.

**Contract**, the **Priority table** and scored touches need a fitted Priority for each entry in their calculation. If a parameter is missing, xado directs you to **Rate**. An explicit zero is a valid fitted value. You can still browse, edit, claim a touch that already has a saved Score, or use **Claim → No bounty**.

**Rate** ranks tournaments with at least two participants. Each active recursive Priority tournament has its own row. **Start highest** picks the first row. You can also tap any row to start that tournament. All questions in the session stay within it, including after skipping, editing or continuing a round.

When any item has **0 min**, **Mint** appears beside the **Rate** heading with a count. Tap it and choose a positive duration to save it and advance to the next item. **Skip** keeps the value at zero and moves on. Each **One Mint** folder appears once for its whole subtree. Live and locked cards are included. Once all durations are positive, the button disappears from Rate. These edits leave comparisons and total variance unchanged.

The **Total variance** chart sums every tournament in the list at full precision. Under the current total, **Badge clears at** shows the threshold for the Home dot. It updates when the tournament card counts or the **Variance per card** setting change.

The chart opens on **Today** (from local midnight). Choose **2d** for 48 hours, **7d** for seven days or **1m** for one calendar month. The signed change compares the current total with the value just before the first recorded rating in that period. Eligible cards and touch ages can change between ratings.

Tap, drag or use the arrow keys to inspect the time and the totals before and after a rating. Every answer, including a draw or a rating started from a card, saves both totals with the comparison. They work offline and travel with backups and encrypted sync. Deleting a comparison removes its point. Earlier comparisons without recorded totals remain part of the model.

To rate one card, open it and tap **Rate**. The round starts immediately. Every pair includes that card and an eligible opponent in its tournament. If the card shares a Uniform folder’s Priority, xado shows which folder owns it. **End session** returns to the card.

Tap **Lockout** beside **Edit** on either side of a matchup. Choose a duration or an end time, then tap **Apply lockout**. Rate looks for a new pair without recording an answer. Locking a competing folder affects every card in it and its subfolders.

Inactive cards sit out of Rate, Contract draws and the Score baseline. They contribute nothing to current Rate variance, card counts or the Home badge threshold. A card returns when all its lockouts have ended and there are no outstanding claims on the card or its branch.

A folder sits out when all its cards, including those in subfolders, are inactive. Historical comparisons still inform the model. Previously logged variance totals stay as recorded.

Every fit weights each unarchived comparison by `2^(-age in days / half-life in days)` using the time since you answered. With the default half-life, a new result has full weight, a 50-day-old result has half weight and a 100-day-old result has quarter weight. This affects both ratings and uncertainty. The touch ages shown for recurring cards still describe how long it has been since each card was touched in the question. Saved ratings stay in place between fits.

**Total variance** is the sum of the current rating variances of all eligible entries in a tournament. A representative folder counts once regardless of how many cards it contains. **Variance per card** divides the unrounded total by the **Cards** count. Both variance columns show one decimal place. The tournament list and **Start highest** use each tournament’s total. The Home badge and chart use the sum across all tournaments, calculated before rounding. During a round, the top right shows the tournament total. After each saved answer, the number in parentheses shows the change from the previous total. A negative change means uncertainty fell.

For recurring Priority entries, Rate evaluates uncertainty at the actual time since the entry’s last touch, using the same seven-day estimate as Contract for an untouched entry. Other ratings use their constant value. Rate recomputes these variances from the cached covariance matrices when you revisit the list, so touch ages can change without another model fit.

Recurring participants show the hypothetical days since touch above the title. Each item shows its **Maction** below the title when filled in, followed by its tags. Inherited tags show which folder supplied them. Each tag appears once. Tap the item with higher Priority or tap **Draw** between them for a tie. On a keyboard, press **A** or **B** to choose that item, or **Space** for a draw. **Edit** opens that item without recording a vote. **Comparisons** records which participant rated higher. **Skip** excludes the question for this session without recording an answer.

After every answer a local worker refits Priority across tournaments using the comparison history. The progress bar tracks the current step, including uncertainty estimation, item variances and the search for the next pair. It restarts for each step. The answer and fitted parameters are committed together. A failed fit leaves the library unchanged. Open **Last answer saved** to check score changes, fitted probabilities and uncertainty at the same touch ages. Rate pauses at the round length set in **Settings → Parameters → Rate**. Tap **Continue** for another round. When you started from Home, **End session** returns to the updated tournament list.

Open **Priority table and model fit** for ranks, means and standard deviations at touch age zero. Tap a row to open the card or folder. **Refit tournaments** refits Priority without adding comparisons. The model uses tournament constraints, five decay scales, sharing rules and a draw parameter.

For each candidate question, Rate estimates the **expected reduction in each current rating’s variance** across A wins, B wins and Draw. The pair score is `sum(Δᵢ^p)` across all entries in that tournament, where Δᵢ is the expected reduction for entry i. Rate includes effects on other entries through shared parameters and correlations. It searches hypothetical touch ages and refines the best candidates on a log scale. Those hypothetical ages affect what you are asked, while the objective always values improvements at the actual touch ages. The pair score also appears in **Prediction** and **Last answer saved**.

## Card and folder editing

Under **Priority**, the current estimate shows a smaller **± 1 SD** when the fit includes uncertainty data. For example, `3.2000 ± 0.20` means the estimated standard deviation is 0.20. Both numbers use the current touch age for recurring Priority, including the folder’s own touch age for an inherited rating.

Use **New card** in **Tree** or **Browse**. Open **Edit card** from a card, or **Edit** during Contract or Rate, to change the title, Maction, notes, URL, domain, tags, Recurring or destination folder. **Touch now** logs a touch directly.

The folder picker uses the same hierarchy as **Tree**. Choose **+ New folder** at the top or tap **+** beside any folder to create a subfolder. Enter its name and choose **Create folder** to select it. You can repeat this to create a nested path. Saving the card, move, folder or requirement also saves the new folders it uses. Cancelling discards them.

In **New folder** or **Edit folder**, choose **Parent folder** to set its location. When moving a folder, its own branch is hidden from the choices. In **Lockout**, choose the card itself or one of its parent folders.

An amber dot beside a title marks a **Live** card. A card can show both the dot and the green **∞** for **Recurring**. Live status comes from synced touch history. In a requirement, enter `live` under **Any tag** to match items awaiting a claim.

## Capture links from Emacs and Shortcuts

Use the existing **L** and **l** templates in Emacs or the existing iPhone Shortcut. Emacs appends to `~/Documents/xado/my_data/links_from_capture.txt`. Shortcuts continues to append to `links.txt` in its iCloud folder. Each line contains `YYYY-MM-DD|URL|notes`. The notes can be empty. Keep both files as append-only logs.

### One-time setup on the Mac

Set your Emacs capture templates to append to `~/Documents/xado/my_data/links_from_capture.txt` if needed. Run these commands in Terminal with your existing Python 3 and Deno installations.

```sh
cd "$HOME/Documents/xado/web"
git push origin main
python3 -B tools/install_capture.py
```

The installer reads only the two active logs and their private progress file, `my_data/capture_state.json`. Keep that file with your logs. A fresh setup starts at the end of the existing logs. Reinstalling keeps the checkpoint and any unsent links. The installer leaves your Emacs configuration alone.

Once Cloudflare finishes deploying, reopen the installed xado app online on both devices. Capture a link and leave either app open. Check **Tree → link → inbox** for ordinary pages or **Tree → link → video → inbox** for YouTube and youtu.be links. The app creates missing folders. Open the card to check its title, URL, notes, domain and CaptureDate.

### Timing and troubleshooting

The [Mac LaunchAgent](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) runs at login and every minute while the Mac is awake. It waits for 15 seconds of inactivity on a file before reading it. Leave time for iCloud to deliver Shortcuts changes. Capture works without a connection. Delivery to xado waits for the Mac to be online and a linked app to sync. No Terminal window needs to stay open.

The Mac requests titles directly from the captured sites and follows redirects. It tries Reddit post titles and falls back to the post slug, then Open Graph, Twitter and HTML titles. If no title is available, the card uses the domain and path. Websites can see these page requests. The text files on your Mac contain plaintext and belong outside the Git repository.

To check the sender, run `cat "$HOME/Documents/xado/my_data/capture_status.txt"`. **Capture up to date** means the sender has handed off the links. Open xado online and use **Data & sync → Sync now** to check delivery. A device with unsent edits or a newer remote copy finishes syncing those first. The next sync processes waiting links. Resolve any sync conflict in xado before retrying.

If the status file is missing, check `launchctl print "gui/$(id -u)/dev.xado.capture"` and `~/Library/Logs/xado-capture.log`. Check that the helper can read Documents and the downloaded Shortcuts file. A malformed or oversized line stays in the source file for correction. Other valid lines still go through. A network failure leaves the record pending for the next run.

To stop the helper and remove its automatic startup entry, run

```sh
launchctl bootout "gui/$(id -u)/dev.xado.capture"
rm "$HOME/Library/LaunchAgents/dev.xado.capture.plist"
```

This leaves the logs, Emacs configuration, cards and progress intact.

## Deleting items

To delete a folder, open it in **Tree** and choose **Edit folder → Delete folder**. Check the folder path and the total numbers of cards and subfolders before confirming. Deletion includes everything nested inside, even if a search hides some rows.

Choose **Delete card** directly on the card page or inside **Edit card**. Deleting a card or folder keeps past touches and comparisons for history and model fitting. The confirmation lists any affected Contract presets and requirements. Replace missing references in **Settings → Contract → Presets** and review folder paths in **Settings → Requirements**.

Deletions sync to linked devices. There is no undo. You can save a backup first using the database icon. Restoring a backup replaces the whole library.

## Private history

Touches and comparisons are part of the local library. Linked devices share them through encrypted sync. Check both counts using the database icon. To set up a new device, use **Sync from another device**.

The touch log matches each event by Note ID and millisecond time. Earlier reviews are labelled **Review**. Each comparison keeps both participants, the result, timestamp and days since touch. **N/A** means the comparison did not use a touch age. Events found only in older logs or snapshots, including removed comparisons, appear as **Archived** and stay outside the current model.

## Recurring cards and folders

The green **∞** marks items that are recurring, including those covered by a folder’s **All recurring** setting. Folders with **Branch** set to **False** or shown as **N/A** have no marker. The symbol appears only on screen, so saved titles, search and CSV exports stay unchanged.

A **Uniform** folder shares its Priority score with its contents. Its own **Recurring** switch controls the shared score. For example, a recurring link inbox can contain one-off links. Turn on **All recurring** inside the inbox to make the links recurring too. The folder’s touch history determines its shared score. Touching a link records a touch on that link alone.

Use the **Recurring** switch in card details or directly below **Branch** in a folder’s settings in **Tree**. Folders offer this switch only when **Branch** is **Uniform** or **Recursive**. Setting **Branch** to **False** hides the switch and preserves your choice for later. The switch saves immediately and syncs with the library. When the change affects a participant’s Priority model, xado updates the fit on your next visit to Rate. The same switch in the editor takes effect when you choose **Save**.

When an item inherits **All recurring**, its **Recurring** switch is on, greyed out and labelled with the source folder. The editor updates the label when you choose a new parent. When the rule stops applying, the item’s own saved choice returns.

## Folder metadata

Open a folder in **Tree** to see its title, notes, tags and Priority above its contents. Expand **All folder details** for the full fields, IDs, last touch and fitted parameters. The top level has no name, metadata panel or folder settings.

In **New folder** or **Edit folder**, enter tags separated by spaces and choose **Save**. Every card and subfolder inside inherits those tags, including items you add later. **Requirements** and **Contract** use both direct and inherited tags. Tap a requirement on a Contract choice to mark it unsatisfied for the session.

Inherited tags show their source folder. Edit them there. Moving an item updates its inherited tags automatically. A tag added directly to an item stays with it when you move it or remove the same tag from a parent.

To move a folder and everything in it, open it in **Tree**, choose **Edit folder**, select a **Parent folder** and choose **Save**. Choose **Top level** to move it out of all other folders. The picker excludes the folder itself and its descendants. You can also change **Folder name** in the same edit. Names must be unique within the chosen parent.

Cards and folders keep their IDs. Requirements that reference the moved folder or its descendants follow them. Direct lockouts, preset references and history stay linked. Past touches and comparisons keep the titles recorded at the time.

The new ancestors determine inherited parameters, requirements and lockouts. Rate uses the new hierarchy at the next fit. Each folder keeps its own settings, so moving it out of a folder that overrides them restores those settings.

**New folder** and **Edit folder** both offer **Folder name** and **Title**. The name determines the path you see in Tree and folder pickers. The optional title describes the folder in Rate, the Priority table and folder details. A title you enter stays the same when you rename or move the folder, even if it matches the original name. Clear it to use the folder name again. Older folders that display their path keep that default until you enter a title.

Folder metadata has its own Note ID so inherited scores stay linked to the right history. Backups retain scheduling details and reviews.

### Mint

Mint is a manual duration. New cards start at **0 min** unless they inherit a folder’s duration. Existing blank values open as zero. On a card, tap **−** or **+** to move through **0**, **1**, **5**, **15**, **30**, **60** and **120** minutes. Each step saves immediately. Tap the middle button to choose an exact value. Returning to **0 min** puts the item back in **Rate → Mint**.

When adding or editing a card, use the same buttons or select an exact duration. Changes take effect when you save the form. If you switch to a folder with a shared duration, the controls show its value and become read-only. Switching back before saving restores your draft.

Turn on **One Mint** in a folder to share a single duration throughout its subtree. Tap **Mint** in the folder summary to set it. Cards display the inherited value and link to the folder where you can change it. Turning sharing off restores each card’s or nested folder’s own saved value. Contract limits use the duration shown on the card, including any inherited value.

### Folder parameters

Open a subfolder in **Tree** and choose a **Branch** setting to control how it participates in Rate and Contract.

| Branch | How Priority works |
| --- | --- |
| **False** | The contents compete directly in the parent tournament. The folder has no Priority of its own. |
| **Uniform** | The folder competes as one entry. All descendants share its Priority. |
| **Recursive** | The folder competes as one entry in its parent tournament and runs a separate tournament for its contents. |

When an ancestor shares Mint, **One Mint** shows **N/A** with the inherited duration and the name of the folder providing it. The saved preference takes effect again when the ancestor stops sharing or the child moves outside that branch.

Under **Uniform**, subfolders show **Branch** as **N/A** and hide their own **Recurring** switch. Contract draws all eligible cards in the Uniform folder together, even across nested subfolders. Under **Recursive**, subfolders can choose their own Branch.

**Overall** identifies the top tournament in Rate and the Priority table. The purple icon and heading mark active Priority tournaments, so a Recursive subfolder under **Uniform** stays gold.

Every folder offers two switches for its contents. Neither changes the folder’s own entry.

- **All recurring** makes the entries inside the folder recurring.
- **Share decay** gives recurring entries a common decay shape while preserving their individual total weights. It has no effect on constant entries. Without saved settings, xado previews this option using any existing fitted curves.

With **Branch** set to **False**, these settings apply within the current tournament to the folder’s contents, including entries in nested folders with **Branch** set to **False**. Sibling folders can share decay independently. If two nested folders enable the same setting, the outer folder supplies it until you turn it off or leave its scope.

A **Recursive** or **Uniform** subfolder participates as one entry in that group. Its contents follow its own settings. **Recursive** applies both switches in its separate tournament. Inside **Uniform**, **All recurring** applies to the cards and **Share decay** takes effect once the cards have separate Priority scores.

Changes save immediately on the device, including offline, and sync automatically when connected. Card details and **All folder details** show the Priority source and tournament. **Unrated** means the item has no fit yet. Open **Rate** to fit pending changes. You can also choose **Refit tournaments** there to rebuild the model manually.

## Connect the Mac and iPhone

Use the installed apps for [xado.hjgiles001.workers.dev](https://xado.hjgiles001.workers.dev/). Start with the Mac app that already shows your cards. Leave that app installed and keep the original backup. A Safari tab or a localhost preview can have separate storage.

1. **Publish the update once.** Run the following in Terminal, then wait for Cloudflare’s **xado** deployment to succeed.

   ```sh
   git -C "$HOME/Documents/xado/web" push origin main
   ```

2. **Mac.** Reopen xado online. Click the database icon in the top right to open **Data & sync**. Check the card count. Copy the private key with this command.

   ```sh
   pbcopy < "$HOME/Documents/xado/private/xado-sync-key.txt"
   ```

   Paste it into **Private sync** and click **Enable sync**. Wait for **Last synced**. This sends the first encrypted copy to your Cloudflare Worker.
3. **iPhone.** Open xado from the Home Screen while online and tap **Browse → Sync from another device**. On the Mac click **Copy sync key**. Immediately paste into the iPhone key field using [Apple Universal Clipboard](https://support.apple.com/en-us/102430) and tap **Enable sync**. If clipboard sharing is unavailable, transfer the key privately to your own phone, for example by AirDrop. A phone that already has cards can use the database icon instead.
4. **Verify.** Compare the card, touch and comparison counts on both devices. Tap **Done** and open a familiar card in **Browse**. Wait for **Ready offline**. Quit xado, turn off all network connections including Wi-Fi, restart the device and open xado from its icon. Check the same card and its details. Reconnect and tap **Sync now** to check the timestamp.

Keep the key file private and save a recovery copy in a password manager. Anyone with this key can read and replace the synced library. Paste it only in your own trusted xado app. A connected device remembers the key in IndexedDB and can copy it again. The app cannot recover a lost key from the server.

### If adding or editing a card feels slow

On the same device, before reloading, open the database icon → **Diagnostics → Copy log**. Look for **Add card** or **Edit card**. Each save reports elapsed milliseconds for any wait on an existing sync, the library update, IndexedDB writes and the page redraw. A save still in progress after two seconds logs the current step. Opening the Add form is timed separately. Typing and the background upload after saving are outside the save time. A deferred **Rate** fit has its own timings.

The log keeps the latest entries on the device and omits titles, notes, URLs, tags, identifiers and sync keys.

### If xado gets stuck starting up

Keep xado installed and leave website data intact. Open the installed app online so it can check for an update. Each release has its own JavaScript directory. The offline installer checks the downloaded scripts against the release before switching over. The updater runs independently of the card library.

If startup fails or takes over 15 seconds, expand **Diagnostics** and use **Copy log**. Then try **Reload xado**. After a successful start, the same log is in **Data & sync → Diagnostics**. It includes the release, launch steps, offline file checks and the most recent saved issue. The log stays on the device and excludes card contents and sync keys.

If an answer takes a while to save, look for **Rate answer** in **Data & sync → Diagnostics**. The log separates time spent waiting for sync, fitting Priority, searching for the next pair and saving locally. The last answer of a round skips the pair search.

If Rate gets stuck choosing a pair, **Stop** cancels the calculation. Select the tournament again to retry. If the worker never starts, Rate offers a retry after 10 seconds. Model fitting and pair selection each have a separate 60-second timeout. The log shows where the calculation stopped and how long it ran. If the problem recurs, use **Data & sync → Diagnostics → Copy log** before restarting xado.

### If xado cannot open the database

Keep xado installed and leave its website data intact. **Ready offline** checks the app files. **Last synced** in **Data & sync** confirms a data sync.

1. On the device with your current cards, open **Data & sync → Sync now**. Wait for **Last synced**. Save a backup under **Backups & local storage**.
2. Open the affected app from its installed icon while online. Leave it open so it can update. If the device missed a database upgrade, xado checks its saved sync connection and downloads a verified copy automatically. Tap **Retry** if the connection was interrupted.
3. Check the card, touch and comparison counts in **Data & sync** on both devices. Reopen offline to verify local storage.

Recovery only downloads. It requires a device with no pending edits, a matching library and profile, and a synced revision at least as recent as the device’s last sync. Xado checks for concurrent edits and saves the database and sync checkpoint in one transaction. If recovery pauses, report the exact message including the two database versions. Keep your sync key and backup private.

### How changes move

After setup, xado checks on launch, on returning to the foreground, when reconnecting and every minute while visible. Edits and backup restores save locally first, then sync automatically. The other device can be off at the time. Open it online later to catch up. A device with no cards only downloads. **Sync now** checks immediately. The database icon has an amber outline if sync needs attention.

Xado syncs the entire library when it changes. If both devices make independent edits before syncing, sync pauses. Save a backup on each device and check your settings on both. Folder edits can leave the card count and snapshot date identical. Choose **Use synced copy** to replace this device’s data or **Keep this device’s copy** to replace the shared version. The app checks for newer changes before either choice. It will refuse to replace a different library ID.

## Manual snapshot for questions about your library

The installed app keeps its database in the browser’s private storage. To make the latest synced library available to Codex in this workspace, open **Data & sync** on each device where you made changes and wait for **Last synced**. Unsynced changes stay on that device.

Run this in Mac Terminal whenever you want to refresh the copy.

```sh
deno task --cwd "$HOME/Documents/xado/web" snapshot
```

The command downloads the current encrypted revision from your sync service. It verifies the copy using your existing Mac key and prints the revision, download time in UTC and total card count. It never uploads changes or collects pending captures. A failed refresh leaves the previous file in place. There is no background refresh.

The encrypted library is saved in `~/Documents/xado/private/snapshot/xado-library.enc`, outside the Git repository. The revision and download time are readable in the file. Anyone who can access both this file and `private/xado-sync-key.txt` can read the library. Keep both private. Each refresh replaces the previous snapshot, so continue to save independent backups.

To see the last snapshot’s card count and download time offline, run

```sh
deno task --cwd "$HOME/Documents/xado/web" snapshot:summary
```

For other questions, Codex can call `readSnapshot()` from `tools/snapshot.ts` in the `web` directory. It returns the validated library, revision and download time. Use the saved copy with read access to the snapshot and key only. Report the download time and query only the requested data. The older numbered JSON exports in `private` are historical.

## Local data and backups

Open the database icon → **Backups & local storage**. **Save backup** exports a plain JSON file with the cards, folder metadata, switch settings, touches, comparisons, fitted scores, private requirements, home coordinates and timed lockouts. It excludes the sync key. Keep backups private and separate from the key.

**Restore backup** accepts complete `xado-cards-v12` backups with current card, folder and parameter metadata and both history tables. Older formats and backups with obsolete metadata are rejected without changing your library.

Check the card, touch and comparison counts before confirming. Restoring replaces the entire library, including settings, and syncs to linked devices. If the backup lacks private settings, restoring it removes existing requirements, presets and saved home locations. To view a backup separately, disconnect that device first.

**Disconnect this device** clears the saved key and stops sync here. **Remove local copy** also erases this device’s cards and history. Both leave the encrypted server copy and other devices alone. Disconnecting does not revoke other copies of the key. The server holds the latest snapshot, so keep independent backups.

**Ready offline** checks the installed app files. **Persistent** means the browser granted additional storage protection. **Best effort** means the browser can reclaim space. Clearing website data can erase the local copy. Anyone with access to the unlocked app can see local data. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Task identity

The Note ID identifies each task in Tree, Browse, Contract, Rate, Requirements and history. Each task keeps its scheduling data and reviews together. A card with multiple templates appears once and retains every schedule. The first schedule determines the active folder.

## Sync design

Xado opens IndexedDB version 12 and uses `xado-cards-v12` for backups and synced copies. Rules, presets, lockouts, home coordinates, the Priority model summary and retired participant metadata live alongside each library in `info`. The `touches` and `comparisons` stores reference Note IDs and retain history after deletion. Each folder stores manual Mint sharing in `parameters.oneMint`, its Gaps grouping in `parameters.oneGap` and its Priority options in `parameters.branch`, `parameters.allRecurring` and `parameters.shareDecay`. Card and folder metadata include `recurring` and `mint`. Mint is a number of minutes. Zero means the item needs a positive duration. The `states` store holds a single Priority fit per rated card or folder, keyed by Note ID. The separate `sync` store holds the key, pending status, revision and a local write stamp. Each edit, restore or download commits the data and its checkpoint together. A stale window cannot overwrite a newer local transaction.

This deployment serves one private library. The browser uses [HKDF](https://developer.mozilla.org/en-US/docs/Web/API/HkdfParams) to derive separate authentication and encryption keys from a 192-bit random secret. It compresses the library and [encrypts it with AES-GCM](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/encrypt), using a fresh 12-byte nonce and authenticating the revision. The Worker checks a bearer token against its one-way SHA-256 verifier. The raw secret, token and card contents stay out of Git and the app bundle. The Worker receives the token, ciphertext, size and revision. Trust the code deployed to this origin and protect the accounts that can change it.

The Worker routes `/api/sync` to one [SQLite-backed Durable Object](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) configured by `wrangler.jsonc`. Deployment supplies the binding and migration. The server only accepts library writes based on the current revision. The app limit is 4 MiB per encrypted snapshot. The service worker only caches app assets.

The Mac sender uses `private/xado-capture.json` with a separate upload credential, encryption key and receipt key. Keep it private. Only the one-way verifier goes in `wrangler.jsonc`. The sender can submit encrypted records up to 64 KiB to `/api/captures`. It cannot read or replace the library using that credential. Each receipt identifies the source, date, URL and occurrence, so deliberately capturing a link twice adds two cards. Editing the notes of a delivered entry does not update the existing card.

When a linked app has no pending changes and is at the latest revision, it can collect up to 16 queued links per sync. It decrypts them and creates the cards on the device. Missing Priority values are filled in when you open Rate. The Worker commits the updated encrypted snapshot and clears those payloads in the same transaction. Opaque receipts remain to prevent duplicate delivery. A failed transfer leaves either the queued links or the committed library available for the next sync.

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

The Git repository starts in `~/Documents/xado/web`. Its remote `origin` points to [henryjon/xado](https://github.com/henryjon/xado). Git ignores the generated `dist/` and ZIP. Local edits stay on this Mac until committed and pushed.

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
- `deno task test` to rebuild and test offline caching, backup validation, IndexedDB persistence, tournament settings, private rule matching, Contract sampling, offline worker refits, edits, history preservation and filtering, encrypted transfers, conflicts and retries against in-memory SQLite. Run the device checklist as well.
- `python3 -B -m unittest discover -s tests` to test capture parsing, title handling, retries and the Mac installer with temporary files.

The build hashes the app files into the service worker revision. Installed copies check for updates on launch, returning to the foreground and reconnecting. A complete download activates automatically. A failed update leaves the previous version usable.
