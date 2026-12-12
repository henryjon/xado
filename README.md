# xado welcome app

This is a standalone installation test for Mac and iPhone. It displays “welcome to xado” and stores one local test ID. It never opens Anki or reads the existing project. No accounts, tasks or sync are built into this version.

## Test on the Mac first

If the local server is already running on port 8787, open or reload [the local preview](http://127.0.0.1:8787/) in Safari. Otherwise, paste this one command into Terminal from any directory.

```sh
python3 -m http.server 8787 --bind 127.0.0.1 --directory "$HOME/Documents/xado/web/dist"
```

Leave Terminal open and visit [http://127.0.0.1:8787/](http://127.0.0.1:8787/). Look for **welcome to xado** and wait for **Ready offline**. Tap the status to see the test ID. Press **Control-C** in Terminal to stop the server, then revisit the same address in the same browser to check offline access. The local preview has its own ID.

### If the page returns 404

Python resolves `--directory` relative to the folder where you started it. From `~/Documents/xado`, the correct relative path is `web/dist`. From `~/Documents/xado/web`, it is `dist`. Stop the old server with **Control-C** and use the full command above to avoid this ambiguity. For an **Address already in use** error, check whether another Terminal window is running the server.

Use the HTTPS production address below for the iPhone and for an installed Mac app that can receive updates without a local server. [Service worker requirements](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register)

## Publish to henryjon/xado

The Git repository starts in `~/Documents/xado/web`. Its remote `origin` points to [henryjon/xado](https://github.com/henryjon/xado). The sibling Anki project is outside this repository. Git ignores the generated `dist/` and ZIP. Local edits stay on this Mac until committed and pushed.

### First push from this Mac

The local repository uses the GitHub CLI for HTTPS authentication. Select the `henryjon` account, then push the existing commit.

```sh
cd "$HOME/Documents/xado/web" &&
gh auth switch --hostname github.com --user henryjon &&
git push -u origin main
```

The [account switch](https://cli.github.com/manual/gh_auth_switch) changes the active GitHub CLI account on this Mac. If login is needed, run `gh auth login --hostname github.com --web`, sign in as `henryjon` and retry. If Git reports **fetch first** or **non-fast-forward**, preserve the existing remote commits. Run `git fetch origin` and inspect `git log --oneline --graph --all -10` before integrating the two histories. Avoid a force push.

### Cloudflare Pages settings

In [Workers & Pages](https://dash.cloudflare.com/), open the existing project for `henryjon/xado` and check the build settings. If you have only authorized the GitHub app, select **Create application → Continue to Pages → Import an existing Git repository** and choose `henryjon/xado`. The production branch is selectable after the first push.

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Framework preset | None |
| Root directory | Leave blank |
| Build command | `npx --yes deno@2.9.2 task test` |
| Build output directory | `dist` |

Enable automatic production deployments. Save the settings, then deploy or retry the latest build if needed. Each push to `main` triggers a build. The command type-checks the app, generates the static files and runs the tests. Only a successful build publishes `dist/`. Use the stable production HTTPS address ending in `.pages.dev` on both devices. The hosted app is public by default. The test IDs stay in IndexedDB on each device. [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)

If the dashboard has a **Deploy command** field instead of a **Build output directory**, that project uses [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). For a static Worker, use the same build command and deploy the generated directory using `npx wrangler deploy --assets ./dist`. Use the production address Cloudflare assigns to that Worker.

## Install on both devices

1. **Mac** — Open that address in Safari. Use **File → Add to Dock → Add**. Launch xado from the Dock while online. [Apple’s Mac instructions](https://support.apple.com/en-us/104996)
2. **iPhone** — Open the same address in Safari. Tap **Share** (or **… → Share**) and **Add to Home Screen**. If needed, scroll to **Edit Actions** to enable that option. Turn on **Open as Web App** if shown. Tap **Add**. Open xado from its Home Screen icon while online. [Apple’s iPhone instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)
3. Wait for **Ready offline** inside each installed app. A Safari tab can have its own storage. Use the installed icons for all subsequent tests. You can close Safari and shut down the Mac without affecting the phone.

## Verify a cold launch and local storage

- In each installed app, tap **Ready offline**. Note its eight-digit test ID separately. Different devices should usually have different IDs. **Save backup** exports that ID to JSON. To test offline restore, save a copy locally in Files or Finder, then select it with **Restore**.
- Fully quit xado. Swipe it up from the iPhone app switcher. Use **Command-Q** in xado on Mac.
- Enable Airplane Mode and switch Wi-Fi off on iPhone. Turn Wi-Fi off and disconnect Ethernet or tethering on Mac.
- Open both icons, check the welcome screen, tap **Ready offline** and compare the IDs. Quit again, restart both devices and verify they are still offline before launching xado from each icon. Each ID should still match the one recorded for that app.
- If a check fails, note the device, OS version, screen message and which step failed. Reconnect and open the app again. Keep the app installed and preserve its storage for diagnosis.

**Ready offline** means the active service worker has verified the app files and xado has read back its ID from IndexedDB. **Persistent** means the browser granted extra eviction protection. **Best effort** means the files are currently present but the browser can reclaim space. Clearing website data can remove the ID and the offline copy. [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

## Development

Edit `src/`. The welcome screen uses TypeScript, CSS, local SVG and PNG assets, and a service worker. The Deno build has no third-party packages. From this directory on the Mac, run

- `deno task start` to type-check, build and serve the local preview.
- `deno task test` to rebuild and exercise the generated worker with Deno Cache Storage, a simulated network and service worker events, plus backup validation. Run the device checklist as well.
- For a release, review and commit the intended source changes, then run `git push origin main`. Cloudflare builds the commit automatically. Check the deployment status in **Workers & Pages**. [GitHub integration](https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/)

The build hashes the app files into the service worker revision. Installed copies check for updates on launch, returning to the foreground and reconnecting. A complete download activates automatically. A failed update leaves the previous version usable. There is no task migration or cross-device data transfer yet.
