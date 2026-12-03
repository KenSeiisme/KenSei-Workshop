# Short-form media editing

Video Studio, Audio Studio and Subtitle Studio process media on the current device. Editing projects save layout, source-slot metadata, subtitles and processing settings; they never save original media, rendered output, Blob URLs or decoded audio. Reopen a project, select the original files and explicitly confirm the source mappings before preview/export.

## Video Studio

- Select a video clip for **Speed & fades**. Speed is 0.5–2× in 0.05 steps; sound pitch follows speed. Source-attached captions follow the same mapping.
- Fade in/out and **Fade-black at next cut** use 0–2 seconds. Fades must fit within half the clip; a cut transition must fit both neighbors. Transitions do not overlap clips or change the finished duration.
- In the mixer, assign **Normal**, **Voice** or **Music**. **Voice priority** reduces Music by 6–24 dB (default 12), with an 80 ms attack and 250 ms release. Voice clip intervals include their silent sections; this is not speech detection.
- Independent audio and caption tracks keep their absolute positions when source speed changes. An item extending past the new end blocks export until adjusted.
- Audio Studio exports arrive in the source library; add them to the timeline yourself. An SRT/VTT-only transfer creates an independent caption track. If all four caption tracks exist, select and confirm the one to replace.

## Audio and subtitles

Audio Mix shows source waveforms on clips and a keyboard/pointer playhead. Split at the playhead, duplicate, undo/redo, or set a looping preview region. Track roles and Voice priority use the same parameters for offline preview and export. Preparing a new mix does not automatically play it.

Subtitle Studio loads only the selected 30-second waveform window. Use the playhead to fill cue start/end, then save the cue. Play or loop a selected cue and undo/redo text or timing edits. Unsupported media codecs leave text editing and subtitle downloads available.

## Saving safely

**Editing projects** provides a named save, Save as new, Open, local recovery and JSON import/export. Guests save on this device; signed-in users manually save private drafts to Workspace. The 400 KB save limit leaves oversized edits available for JSON backup, without truncating cues. JSON imports have a 6 MB limit.

Source slots show the expected filename, duration and dimensions. Video relinking probes the replacement and requests confirmation; Audio Mix requires confirmation of every slot. A short or incompatible source cannot silently shorten a clip. No files are uploaded by these operations.

Account switching keeps the open editor, files and timeline. Use **Save as new** to explicitly copy the current project into the new identity. Concurrent edits retain a separate conflict copy. Retrying a lost save acknowledgement reuses the same save identity.

## Verification

Run `pnpm test:media-workflows` against a built static preview. Set `TEST_BASE_URL`; use `WORKSHOP_BROWSER_ENGINE=firefox` or `webkit` to select another installed engine. Chromium browser CI includes both the media workflow and mocked-account concurrency suites. Database tests run on isolated PGlite, not production.
