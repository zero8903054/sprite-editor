# Project instructions

Read `HANDOFF.md` before editing. User-facing UI and explanations use Traditional Chinese.

- Continue the working application in `dist/`; this directory contains editable source, not generated/minified build output.
- Preserve the user's pixel artwork. Frames are 48×48 RGBA, with nearest-neighbor preview scaling and no resampling of saved data.
- Keep right-facing frames exact horizontal mirrors of one canonical left-facing document. Front and back remain independent.
- Preserve stable eye shapes and black outlines. Do not regenerate or automatically redraw the artwork as part of software changes.
- Keep mouse-click controls for all tools. Keyboard shortcuts are optional conveniences.
- Copy/paste includes transparency, uses displayed coordinates, clips at canvas edges, and makes one undoable action per paste.
- Existing source strips have eight frames; edited or saved strips can have 1–64. Derive frame count from the actual strip width.
- Drive writeback must update existing verified file IDs; no duplicate file creation masquerading as an overwrite. Report preparation, upload, partial success and verified completion distinctly.
- Preserve browser drafts and review notes when changing persistence. Read the current schema and source-hash behavior first.
- The folder is a portable snapshot. No credentials, provider session, or original Git remote is included. `deployment/` is reference-only.
- Validate relevant behavior, keep changes focused, and report what was tested and what remains unverified.
