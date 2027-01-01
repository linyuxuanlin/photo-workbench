# Photo Workbench

[English workspace](https://photo-workbench.wiki-power.com/en/) · [English guide](https://photo-workbench.wiki-power.com/en/guide/) · [中文工作台](https://photo-workbench.wiki-power.com/) · [中文指南](https://photo-workbench.wiki-power.com/guide/)

A local, deterministic finishing station for already-rendered JPEG, PNG and WebP photo batches. Choose a reference frame, tune the explicit recipe, compare source/preview, apply the same recipe, inspect diagnostic pixel-endpoint metrics, and export image copies plus a JSON/CSV delivery record. No generative retouching, upload, automatic color matching, account or analytics. Original files are never overwritten.

## Why this workflow

Batch editing is an established workflow, not a novel feature claim. [Aftershoot's official editing product](https://aftershoot.com/edit/) offers learned editing profiles and paid plans; [darktable describes reusable styles](https://docs.darktable.org/usermanual/development/en/module-reference/utility-modules/shared/styles/) and [batch export](https://docs.darktable.org/usermanual/development/en/overview/workflow/export/). Photo Workbench focuses on a different, narrow workflow: no trained profile or RAW catalog, explicit global settings for rendered images, exact-byte duplicate detection, plain SHA-256 manifest and actual delivery copies in a browser, CLI or MCP. No claim that other software cannot reproduce these features.

## Local use

Node.js 22+. `npm ci && npm run build && npm run preview`; open the loopback URL. The browser holds files only for the current session; reload loses the task. Up to 60 images, 30 MB each, 20 megapixels each, 200 MB browser output batch. Encoded dimensions are checked before bitmap decode; file/decoder errors are isolated. Cancellation stops after the current image. Large sets should be split or handled via CLI. Static images only, no animated files.

### First CLI run with two CC0 scenes

Run `npm ci` once at the checkout root with Node.js 22+. No build or server is needed for CLI or MCP. Use `pwd -P` there to get the absolute checkout path. Replace `/absolute/path/to/photo-workbench` in each example locally. You can then paste either shell block from any working directory on macOS or Linux.

Use a stable local home directory with an absolute, symlink-free path. If necessary, substitute another private local parent for `${HOME:?}`. Each block creates a fresh mode-0700 directory, prints its location for your own use and leaves the results there. Keep local paths private.

```sh
(
  PW='/absolute/path/to/photo-workbench'
  OUT=$(mktemp -d "${HOME:?}/photo-workbench.XXXXXXXX") || exit 1
  printf 'Output: %s\n' "$OUT"
  rc=0
  node "$PW/bin/cli.mjs" batch "$OUT" "$PW/public/demo/recipe.json" \
    "$PW/public/demo/scene-1.jpg" "$PW/public/demo/scene-2.jpg" || rc=$?
  printf 'CLI exit %s\n' "$rc"
  [ "$rc" -eq 0 ] || exit "$rc"
  node "$PW/examples/check-demo.mjs" "$OUT"
)
```

Expect `CLI exit 0` and exactly `001-scene-1.jpg`, `002-scene-2.jpg` and `manifest.json`. The [check](examples/check-demo.mjs) verifies the [demo recipe](public/demo/recipe.json), recomputes both original and copy SHA-256 values against each entry, and prints `manifest.json verified: complete, total=2, exported=2, failed=0`. A failed check exits nonzero. Keep the printed directory for inspection.

### Batch results and safe destinations

Use a fresh private directory on a local filesystem you control. Keep its ancestors and inputs stable until the CLI or MCP call finishes. The batch records the identity or error of every input before creating directories or files. A missing input, including a dangling link, stays `INPUT_NOT_FOUND` even if a successful copy later takes that name. An input alias of an existing output slot fails with `INPUT_OUTPUT_ALIAS`. Each read uses one handle, checks identity, size and change times against preflight, and reads at most the original size. A detected substitution fails with `INPUT_CHANGED`.

The CLI and MCP reserve `manifest.json` exclusively. An existing manifest blocks the batch. Each copy is written privately, synced, closed and published with a no-replace hard link. A name collision fails that entry and preserves the existing file. Successful copies keep their original position numbers. Cleanup is best effort and checks file identity before unlinking.

New directories use mode `0700` and files use `0600`. Existing destinations must belong to the caller with no group or other write bits. Output path components must be real directories. On macOS the standard `/tmp` and `/var` mappings are checked and resolved first. Avoid parent traversal after a named component. Publication uses a pinned directory with a verified macOS `/.vol` or Linux `/proc/self/fd` anchor. Without a working anchor the batch fails closed. Copies require hard-link support. Directory and file identity checks can detect changes but cannot rule out every race, same-user interference, ACL grants or crash damage. Avoid shared, remote or actively synced destinations.

| CLI exit | Result | JSON stream |
| --- | --- | --- |
| 0 | All requested copies exported (`complete`) without a cleanup warning | stdout, also saved as `manifest.json` |
| 2 | File errors (`partial` or `failed`), or `cleanupWarning` even if `complete` | stdout, the saved manifest can lack the warning |
| 1 | Usage, recipe, setup or manifest failure (`failed`) | stderr, check any copies already written |

Wait for the process to finish before reading the manifest. Check the returned `outcome`, `total`, `exported` and `failed` fields. A directory close failure adds `cleanupWarning` to the response after processing. Preserve the outcome and inspect the directory, even if all copies succeeded. A batch error with a warning still exits 1. Each `error` entry includes a stable `errorCode` such as `INPUT_NOT_FOUND`, `IMAGE_PROCESSING_FAILED` or `OUTPUT_EXISTS` and a short `error` message. A missing recipe gives `RECIPE_READ_FAILED` and reusing a completed directory gives `MANIFEST_EXISTS`. No automatic retries or replacement copies.

Batch errors carry top-level `outcome: "failed"`, `errorCode` and `error`. Setup errors return a smaller object with `total`, `exported: 0`, `failed` equal to `total`, and empty `entries`. Manifest fields such as `schema`, `skipped` and `cancelled` are optional in errors. If a report was assembled, its counts describe processing before the batch failure.

For `OUTPUT_CHANGED` or `MANIFEST_WRITE_FAILED`, `manifestState` is `uncertain`. Copies may exist even with empty entries. The manifest may be absent, empty, partial or apparently complete, including after a sync or close failure. Trust the CLI exit status or MCP result over that file. Inspect the destination and verify copies before use. Choose a fresh directory for another run.

Browser manifests count only selected photos in `total`. They report `skipped` separately and count cancellations separately from file errors, so `total = exported + failed + cancelled`. A stopped batch with copies is partial when selected photos remain unexported. Zero copies means failed. Files rejected during import never join the export queue.

Shared reports use source and reference basenames and fixed error messages. Filenames, hashes and visible details can still be sensitive. Review the reports and copies before sharing. CLI arguments and MCP requests may contain full local paths.

Example recipe

```json
{"exposure":0.3,"warmth":8,"tint":0,"contrast":7,"saturation":0,"rotate":0,"crop":0,"format":"jpeg","quality":0.92}
```

The CLI and browser accept a flat recipe or a saved browser recipe object (`recipe` field, optional reference filename). Omitted adjustments use defaults. Unknown adjustment keys, invalid types and out-of-range values fail validation. MCP takes the flat adjustments in its `recipe` argument. The reference is recorded, not automatically matched. Every accepted output is hashed; exact file duplicates are reported, not deleted. The CLI accepts explicit filenames only.

### MCP stdio

The [public descriptor](public/ai-tool.json) is a template. Put the following in your **private local client configuration** if it uses TOML. Replace the placeholder with the physical absolute checkout path, preserving the script as one argument. For JSON clients copy the same `command` and `args` into the private stdio server entry. Ensure the client can find Node.js 22+. Never commit or publish your resolved configuration. A relative script path can start another project's server from the client's working directory.

```toml
[mcp_servers.photo-workbench]
command = "node"
args = ["/absolute/path/to/photo-workbench/bin/mcp.mjs"]
```

1. Before sending any file paths, check `initialize` returns `result.serverInfo.name` equal to `photo-workbench`. After `notifications/initialized`, verify `tools/list` contains exactly `get_recipe_limits` and `finish_batch`. Stop on mismatch and check the configured path.
2. Call `get_recipe_limits` first with `{}`. Parse `result.content[0].text` as JSON and inspect `defaults` and `ranges`.
3. Call `finish_batch` with the two absolute scene paths in `files`, a fresh absolute `outputDirectory` and the flat object from `public/demo/recipe.json` in `recipe`. Both `recipe` and the `reference` filename string are optional. Use only authorized files.

This [standalone client](examples/mcp-demo.mjs) substitutes the checkout path in the descriptor in memory and runs those steps over stdio. It leaves your client settings untouched.

```sh
(
  PW='/absolute/path/to/photo-workbench'
  OUT=$(mktemp -d "${HOME:?}/photo-workbench.XXXXXXXX") || exit 1
  printf 'Output: %s\n' "$OUT"
  rc=0
  node "$PW/examples/mcp-demo.mjs" "$OUT" || rc=$?
  printf 'MCP demo exit %s\n' "$rc"
  [ "$rc" -eq 0 ] || exit "$rc"
  node "$PW/examples/check-demo.mjs" "$OUT"
)
```

Expect `finish_batch isError=false`, `MCP demo exit 0` and the same three verified files as the CLI. The example exits nonzero on tool error. The server itself can keep running after an error. Read `result.structuredContent` or the matching JSON in `result.content[0].text`. Only `complete` without `cleanupWarning` gives `result.isError=false`. Partial, failed and any cleanup warning give `true`. Inspect the returned report and retained files before deciding what to do next.

## Mathematical interpretation

Exposure is linear-light multiplication by 2^EV after sRGB decoding. Relative warmth adjusts red/blue linear-light gains by 2^(±warmth/100), and tint applies green gain 2^(-tint/100). These are not physical Kelvin or colorimetric calibration. Contrast pivots around encoded sRGB 0.5, saturation about Rec.709-weighted encoded RGB luma. Clamp/round to 8-bit. All transforms global; no object/face synthesis. Geometry is EXIF-oriented, rotation and percentage symmetric center crop. Alpha is kept for PNG, white for JPEG. Browser and Node encoders may differ slightly. Embedded EXIF metadata not retained, original ICC profile not retained; visible private details remain. No RAW recovery, color-managed proof guarantee or image authenticity verification.

64-bin brightness histogram and endpoint percentages: ≤2, ≥253 luma and any channel ≥253. Preview uses resized pixels, report uses full cropped pixels before encoding. Increased endpoint flags are conservative diagnostics, not a universal definition of photographic quality. Exact duplicate hash is not perceptual similarity.

## Verification

`npm test`. For live browser regression, install Playwright or set PW_PATH to its importable module and CHROME_PATH to Chrome. Build with `npm run build`, start `npm run preview` and run `node tests/browser.mjs`, `node tests/browser-en.mjs` and `node tests/large-browser.mjs` (or set TEST_URL to a deployed site). Four responsive widths, actual ZIP integrity and matching SHA-256, exact duplicates, corrupt file, cancel, 21 MP rejection/18 MP processing, WebP and no network while editing are tested. The sample scenes are original synthetic illustrations, not photographs, and released CC0. Software MIT.

### Browser selection and delivery

Open `/en/` for English or `/` for Chinese. Language links open a separate session. Both routes load the same application and image processor. The English export translates descriptive warnings and size-limit messages in both manifests. Use status and error codes for automation. Recipe keys, filenames and checksums are independent of the interface language.

Use the strip or arrow keys to navigate. Split view compares the same frame before and after adjustment. Rotation and cropping switch that comparison to separate frames. Preview resolution is limited to 1000 px on the long side. The reference records a filename only.

The three CC0 synthetic samples start with a demonstration recipe and can be exported on their own. The first successful local import automatically skips the samples and keeps them available for comparison. Use “Include demos” (包含合成样片) to include them again. The demo recipe stays active until reset or replaced. A skipped entry has status `skipped` in JSON and CSV, retains the source filename and hash when readable, and has no output. Exported copies retain their original position numbers. Browser JSON entries also record the boolean `synthetic` for built-in demo assets.

Changing inputs, reference, selection or recipe marks the previous export as stale. Its downloads remain available during regeneration. The previous and pending packages share 200 MB, including manifests and ZIP headers. If the replacement exceeds that budget, fails or yields no copies, the prior snapshot stays available. A completed partial batch with usable copies replaces it and shows the count. Download the previous package before regenerating if you need both. Releasing the snapshot and clearing the session each require confirmation. HEIC and RAW require local conversion before import, as described in the [guide](./en/guide/index.html#formats).

The Node suite generates 20 synthetic files, exercises the browser delivery module with the Sharp processor, and checks every ZIP entry against the source files and standalone manifests using `unzip`. The Playwright suite runs the canvas path separately. Set `SCREENSHOT_DIR=playwright-output/redesign` to keep the baseline captures separate.
