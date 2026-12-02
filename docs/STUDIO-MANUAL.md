# KenSei Studio user manual maintenance

Public routes:

- `/projects/kensei-studio/manual/` — English.
- `/zh-hant/projects/kensei-studio/manual/` — Traditional Chinese.

The Studio download page links to the manual in both languages. It is public, while account/admin pages retain their existing authentication and indexing boundaries.

## Source of truth

Edit `data/kensei-studio/manual.json`. Every user-facing text value is an English/Traditional Chinese pair. Sections have stable URL-safe IDs for bookmarks. Supported blocks are paragraphs, notes, ordered steps and tables.

`src/views/studio_manual_view.py` validates and escapes the data, registers text with the existing localization pipeline and renders the contents navigation. `src/styles/studio-manual.css` owns scoped responsive styling. Routes and metadata are registered in `scripts/build.py` and `src/views/localization.py`; the manual reuses Studio's existing social preview image.

The manual's `version` is the app version actually reviewed. Do not automatically replace it with the newest release number without verifying the instructions. Update `reviewed` after checking the matching app source and UI. When changing headings, preserve section IDs where possible.

The 23 effect rows were checked against Studio 0.12.0's shared definitions and translations. When adding effects, verify the table and tests against the app's real library. Do not silently rewrite historical release notes.

## Verification

```sh
python build.py
python tests/unit/i18n-coverage.py
python tests/unit/localization.py
python scripts/verify-structure.py
node tests/browser/studio-manual.cjs
```

The browser test serves the local build itself and checks both languages at desktop/mobile widths, contents links, effect count, keyboard disclosure behavior and overflow. Screenshots go to ignored `_qa/studio-manual/`. To verify deployment, set `STUDIO_MANUAL_BASE_URL=https://kensei-workshop.vercel.app` and run that test again. On Windows it defaults to installed Edge; `BROWSER_CHANNEL` can select another installed Playwright channel.

Use Workshop's pinned package manager and formatters. After checks, push only the intended source files through the existing Git → Vercel branch. Verify the production deployment commit and both public manual URLs. A documentation update must not replace the app installer, release hashes or updater metadata.

## Content boundaries

Keep instructions usable without repository access. Do not publish administrator identities, local paths, network keys, production credentials or private project assets. Separate editor preview from performance mode, USB factory images from OTA applications, and software evidence from physical acceptance. Wireless range/reliability, other controller buttons and high-speed POV must not be claimed as verified based on simulations.
