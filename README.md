# QC Summary Report (v6)

Mobile-first **QC Daily Summary Report (OPRP & CCP Verification)** PWA and Outlook `.eml` generator.

## What's New in v6
- **Modular zero-build architecture** (`styles.css`, `js/state.js`, `js/eml.js`, `js/cropper.js`, `js/ui.js`, `js/app.js`) — still works directly on GitHub Pages with no build step.
- **Instant EML size tracking & size presets** (`Compact 1000px`, `Standard 1400px`, `HD 1920px`) with configurable MB warning indicator.
- **Pre-download validation checklist** — catches unassigned tray photos, incomplete W/O or lot numbers, out-of-range sealing temperatures, and missing MD failure remarks with one-tap "Go fix" navigation.
- **Shift History & Carry Over** — archives up to 14 recent shifts in IndexedDB; restore a past report or carry over W/Os into the next shift in one tap.
- **Enhanced photo tools** — full-screen lightbox viewer, non-destructive crop & 90° rotation (also works directly from the Unassigned Tray), section-to-section photo move, and Undo on delete.
- **Workflow & Sharing upgrades** — collapsible/reorderable/duplicatable W/O cards, OPRP1 quick-pick W/O chips, Sifter "Now" time buttons, Sifter line-toggle filtering, Settings JSON Export/Import, Web Share API support, and Print / Save PDF from Preview.
- **Smarter PWA caching** — network-first for app shell with offline cache fallback and in-app update banner.

## Deploy to GitHub Pages
1. Upload all files and the `js/` folder directly to your GitHub repository root.
2. Go to **Settings → Pages → Branch: `main` / `/ (root)` → Save**.
