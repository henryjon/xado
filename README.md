# xado welcome app

This is a standalone installation test for Mac and iPhone. It displays “welcome to xado” and stores one local test ID. It never opens Anki or reads the existing project. No accounts, tasks or sync are built into this version.

## Install on both devices

Open [xado.hjgiles001.workers.dev](https://xado.hjgiles001.workers.dev/) in Safari on each device while online. The hosted app works with the Mac’s local server stopped.

1. **Mac** — Use **File → Add to Dock → Add**. Launch xado from the Dock while online. [Apple’s Mac instructions](https://support.apple.com/en-us/104996)
2. **iPhone** — Open the same address in Safari. Tap **Share** (or **… → Share**) and **Add to Home Screen**. If needed, scroll to **Edit Actions** to enable that option. Turn on **Open as Web App** if shown. Tap **Add**. Open xado from its Home Screen icon while online. [Apple’s iPhone instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)
3. Wait for **Ready offline** inside each installed app. A Safari tab can have its own storage. Use the installed icons for all subsequent tests. You can close Safari and shut down the Mac without affecting the phone.

## Verify a cold launch and local storage

- In each installed app, tap **Ready offline**. Note its eight-digit test ID separately. Different devices should usually have different IDs. **Save backup** exports that ID to JSON. To test offline restore, save a copy locally in Files or Finder, then select it with **Restore**.
- Fully quit xado. Swipe it up from the iPhone app switcher. Use **Command-Q** in xado on Mac.
- Enable Airplane Mode and switch Wi-Fi off on iPhone. Turn Wi-Fi off and disconnect Ethernet or tethering on Mac.
- Open both icons, check the welcome screen, tap **Ready offline** and compare the IDs. Quit again, restart both devices and verify they are still offline before launching xado from each icon. Each ID should still match the one recorded for that app.
- If a check fails, note the device, OS version, screen message and which step failed. Reconnect and open the app again. Keep the app installed and preserve its storage for diagnosis.

**Ready offline** means the active service worker has verified the app files and xado has read back its ID from IndexedDB. **Persistent** means the browser granted extra eviction protection. **Best effort** means the files are currently present but the browser can reclaim space. Clearing website data can remove the ID and the offline copy. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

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

Leave Terminal open and visit [http://127.0.0.1:8787/](http://127.0.0.1:8787/). Look for **welcome to xado** and wait for **Ready offline**. Tap the status to see the test ID. Press **Control-C** in Terminal to stop the server, then revisit the same address in the same browser to check offline access. The local preview has its own ID.

### If the page returns 404

Python resolves `--directory` relative to the folder where you started it. From `~/Documents/xado`, the correct relative path is `web/dist`. From `~/Documents/xado/web`, it is `dist`. Stop the old server with **Control-C** and use the full command above to avoid this ambiguity. For an **Address already in use** error, check whether another Terminal window is running the server.

## Development

Edit `src/`. The welcome screen uses TypeScript, CSS, local SVG and PNG assets, and a service worker. The Deno build has no third-party packages. From this directory on the Mac, run

- `deno task start` to type-check, build and serve the local preview.
- `deno task test` to rebuild and exercise the generated worker with Deno Cache Storage, a simulated network and service worker events, plus backup validation. Run the device checklist as well.

The build hashes the app files into the service worker revision. Installed copies check for updates on launch, returning to the foreground and reconnecting. A complete download activates automatically. A failed update leaves the previous version usable. There is no task migration or cross-device data transfer yet.
