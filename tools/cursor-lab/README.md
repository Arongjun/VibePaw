# VibePaw Cursor Lab

Open [index.html](index.html) locally, without a server. This standalone snapshot is the visual reference, not the production module. It embeds five earlier renderers for A/B comparison. Dimo and Xiaohei are new. The live source is in `src/cursor/`; `npm run demo:sync` mirrors those modules into the website.

- **Desktop:** Cursor Studio renders all seven packs. The native exporter draws the same characters and props, with fixed per-state hotspots, a transparent edge margin, and eight frames per state. It fits a few wide compositions to the square bitmap and keeps the I-beam still while the companion moves.
- **Interactive:** The Studio test pad and this lab respond to local pointer input. Try a rapid swipe, stop, click twice, drag-select in both directions and release. The Studio checkbox switches back to the real system pointer. No desktop overlay, global input hook or simulated clicks are needed. Native cursor files do not include gesture-triggered effects or world-space trails.
- **Windows:** The two new scheme slots are appended to the original five. Restore the previous cursor scheme in Studio **before downgrading** to a version that only understands five-slot backups.
- **macOS:** The system mapping uses the existing private WindowServer backend. A browser preview does not verify all aliases on a particular OS build.

## Verification

Run `npm run check` and `cargo test --manifest-path src-tauri/Cargo.toml`. To test the Windows encoder without applying a theme, save each result of `buildCursorPackPayloadAsync(pack.id, 64)` from a Windows WebView as `<pack-id>.json` in a fresh directory. Set `VIBEPAW_CURSOR_FIXTURES` to it and run:

```sh
cargo test --manifest-path src-tauri/Cargo.toml export_windows_cursor_pack_fixture -- --ignored
```

This writes a new `ani/` subdirectory and never replaces an existing export. A Windows build 26200 smoke test opened all 119 generated 80px files (64px at 125%) with both LoadImageW and LoadCursorFromFileW. It did not install a scheme. Test real OS aliases, mixed-monitor DPI and restoration separately in an isolated profile before release.
