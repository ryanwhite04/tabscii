# Tabscii

A browser editor and player for text guitar tablature.

Drag normally in the editor for rectangular selection and multiple cursors. Hold Alt while dragging for ordinary text selection. Ctrl/Cmd-click, Shift selection and double-click word selection retain Ace's usual behavior.

## Local use

Install Node.js 22 or newer, then run:

```sh
npm ci
npm start
```

Open <http://127.0.0.1:4181>. The start command builds once and serves the result. Run it again after changing source files. The server listens on all interfaces so Windows can reach a WSL preview; set `PORT` or `HOST` to change the listening address.

To check the exact production files locally:

```sh
npm test
npm run build
npm run preview
```

## Deploy to Netlify

Connect the existing GitHub repository to a Netlify project. The included `netlify.toml` selects Node.js 22, runs `npm run build`, and publishes `dist`. Dependency installation uses the committed npm lockfile; no old Polymer, MIDI.js or Tone installation is required.

For a manual deploy, build locally and upload the **contents of `dist`**, or use an authenticated Netlify CLI to deploy that directory to the intended existing project. A preview deployment lets you check editing and audio before updating the production site.

After deploying, add the chosen hostname (for example, `tabscii.ryanwhite.au`) to that project's domain settings. At the domain's current DNS provider, add the CNAME target shown by Netlify for that hostname. Netlify provisions HTTPS after the DNS record verifies. This does not require moving domain registration or nameservers.

The existing project is [Tabscii on Netlify](https://app.netlify.com/projects/tabscii), site ID `ef98ab52-d484-42cf-a6ee-757ace8370b4`. Its fallback address is `https://tabscii.netlify.app`. It currently uses manual artifact uploads; Git pushes do not automatically deploy until a Git provider is connected in Netlify.

The intended primary address is `https://tabscii.com`. The included `_redirects` file sends `tabscii.ryanwhite.au` requests to the same path on that primary address. Netlify also manages the `www.tabscii.com` redirect. Keep these DNS records at the authoritative DNS provider; the following targets were shown by Netlify during setup:

| Domain | Record | Host | Value |
| --- | --- | --- | --- |
| tabscii.com | A | @ | 75.2.60.5 |
| tabscii.com | CNAME | www | tabscii.netlify.app |
| ryanwhite.au | CNAME | tabscii | tabscii.netlify.app |

Existing mail and verification records should remain in place. After DNS propagates, use **Verify DNS configuration** in the project's Domain management panel to provision HTTPS.

## What gets published

The build explicitly copies the active application, icons, JSON catalogs, text tab files, the pinned Ace runtime, and one piano soundfont. It omits unfinished component demos, the historical local soundfont collection, PDFs, MIDI files, Guitar Pro files and dependency sources. Catalog options without an available text file are removed from the generated JSON. The original source catalogs remain intact.

`dist`, `node_modules`, `.cache` and historical `src/assets` files remain ignored. The build runs from a clean checkout with `npm ci`; never commit generated PDFs or the built site.

The first build downloads the piano soundfont from an immutable revision of MIDI.js Soundfonts. Successful downloads are cached in `.cache` for later builds. A failed download fails the build; a working piano is part of the published site. Other instruments use the public source configured in `src/audio.js` when selected.

## Current limits

Playback schedules samples 100 ms ahead against `AudioContext.currentTime`; a 25 ms timer fills that queue. The playhead is drawn on animation frames using the audio output timestamp (or the reported output latency on older browsers), showing the sounding column rather than the next queued one. Piano and other instruments share this clock. Playback does not require a Worker. If the main thread stalls longer than the queue, playback resumes the remaining sequence without bursting overdue notes.

Tabscii rows with explicit tuning headers such as `|E4` use one base-36 character per fret. Ordinary ASCII guitar tabs use decimal fret numbers, so `10` or `12` is one note. Playback advances by text column rather than a complete musical rhythm model. Technique markers are ignored: bends, slides and hammer-ons are not simulated. Review playback before relying on an imported piece.

The piano samples are included with the site. Selecting another instrument needs access to the public soundfont CDN. Audio begins after a user gesture, as required by modern browsers.

Drafts are stored in the current browser's local storage for the site's origin. They do not sync between devices, browser profiles or hostnames; moving from a Netlify address to a custom domain does not carry drafts over. Download important tabs as text files before switching sites or clearing browser data.

## Attribution and library sources

- [Ace](https://github.com/ajaxorg/ace-builds) is pinned in `package-lock.json`. Its license is copied into the published site as `ACE-LICENSE.txt`; its runtime license notices are retained.
- Piano samples are FluidR3_GM, rendered by the [MIDI.js Soundfonts project](https://github.com/gleitz/midi-js-soundfonts) from FluidR3_GM.sf2. The upstream project identifies this sample set as [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The build pins source revision `044fab8e1456bfafc5776e86dfd6bb8697149aef` and extracts the sample object into JSON without changing the audio. The published site includes `SOUNDFONT-ATTRIBUTION.txt` with the source and license links. Other sample sets in that upstream project have different licenses; check their notices before changing the configured set.
- Existing tablature comes from the files and source credits in this repository, including the Classical Guitar Tablature collection. Preserve the author and arranger credits in each tab. Inclusion in this repository does not establish ownership or redistribution permission for every work.
