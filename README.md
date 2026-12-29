# Photo Workbench

[Open the workbench](https://photo-workbench.wiki-power.com/) · [Guide](https://photo-workbench.wiki-power.com/guide/)

A local, deterministic finishing station for already-rendered JPEG, PNG and WebP photo batches. Choose a reference frame, tune the explicit recipe, compare source/preview, apply the same recipe, inspect diagnostic pixel-endpoint metrics, and export image copies plus a JSON/CSV delivery record. No generative retouching, upload, automatic color matching, account or analytics. Original files are never overwritten.

## Why this workflow

Batch editing is an established workflow, not a novel feature claim. [Aftershoot's official editing product](https://aftershoot.com/edit/) offers learned editing profiles and paid plans; [darktable describes reusable styles](https://docs.darktable.org/usermanual/development/en/module-reference/utility-modules/shared/styles/) and [batch export](https://docs.darktable.org/usermanual/development/en/overview/workflow/export/). Photo Workbench focuses on a different, narrow workflow: no trained profile or RAW catalog, explicit global settings for rendered images, exact-byte duplicate detection, plain SHA-256 manifest and actual delivery copies in a browser, CLI or MCP. No claim that other software cannot reproduce these features.

## Local use

Node.js 22+. `npm ci && npm run build && npm run preview`; open the loopback URL. The browser holds files only for the current session; reload loses the task. Up to 60 images, 30 MB each, 20 megapixels each, 200 MB browser output batch. Encoded dimensions are checked before bitmap decode; file/decoder errors are isolated. Cancellation stops after the current image. Large sets should be split or handled via CLI. Static images only, no animated files.

```sh
node bin/cli.mjs batch ./delivery recipe.json image1.jpg image2.png
```

Use an unused output directory. CLI creates files with exclusive write, reports per-file failures, and writes manifest.json. Example recipe:

```json
{"exposure":0.3,"warmth":8,"tint":0,"contrast":7,"saturation":0,"rotate":0,"crop":0,"format":"jpeg","quality":0.92}
```

Or import a saved browser recipe object (`recipe` field, optional reference filename). The reference is recorded, not automatically matched. Every accepted output is hashed; exact file duplicates are reported, not deleted. The CLI accepts explicit filenames only.

### MCP stdio

```toml
[mcp_servers.photo-workbench]
command = "node"
args = ["/absolute/path/photo-workbench/bin/mcp.mjs"]
```

Tools: `get_recipe_limits` and `finish_batch`. The latter takes local `files` array, `outputDirectory`, optional `recipe` and `reference` string. It writes actual processed copies and manifest. No network. Use only input files authorized by their owner.

## Mathematical interpretation

Exposure is linear-light multiplication by 2^EV after sRGB decoding. Relative warmth adjusts red/blue linear-light gains by 2^(±warmth/100), and tint applies green gain 2^(-tint/100). These are not physical Kelvin or colorimetric calibration. Contrast pivots around encoded sRGB 0.5, saturation about Rec.709-weighted encoded RGB luma. Clamp/round to 8-bit. All transforms global; no object/face synthesis. Geometry is EXIF-oriented, rotation and percentage symmetric center crop. Alpha is kept for PNG, white for JPEG. Browser and Node encoders may differ slightly. Embedded EXIF metadata not retained, original ICC profile not retained; visible private details remain. No RAW recovery, color-managed proof guarantee or image authenticity verification.

64-bin brightness histogram and endpoint percentages: ≤2, ≥253 luma and any channel ≥253. Preview uses resized pixels, report uses full cropped pixels before encoding. Increased endpoint flags are conservative diagnostics, not a universal definition of photographic quality. Exact duplicate hash is not perceptual similarity.

## Verification

`npm test`. For live browser regression, install Playwright or set PW_PATH to its importable module and CHROME_PATH to Chrome. Start `npm run preview` and run `node tests/browser.mjs` and `node tests/large-browser.mjs` (or set TEST_URL to a deployed site). Four responsive widths, actual ZIP integrity and matching SHA-256, exact duplicates, corrupt file, cancel, 21 MP rejection/18 MP processing, WebP and no network while editing are tested. The sample scenes are original synthetic illustrations, not photographs, and released CC0. Software MIT.

### Browser selection and delivery

Use the strip or arrow keys to navigate. Split view compares the same frame before and after adjustment. Rotation and cropping switch that comparison to separate frames. Preview resolution is limited to 1000 px on the long side. The reference records a filename only.

The three CC0 synthetic samples start with a demonstration recipe and can be exported on their own. The first successful local import automatically skips the samples and keeps them available for comparison. Use “包含合成样片” to include them again. The demo recipe stays active until reset or replaced. A skipped entry has status `skipped` in JSON and CSV, retains the source filename and hash when readable, and has no output. Exported copies retain their original position numbers. Browser JSON entries also record the boolean `synthetic` for built-in demo assets. CLI and MCP behavior is unchanged.

Changing inputs, reference, selection or recipe marks the previous export as stale. Its downloads remain available during regeneration. The previous and pending packages share 200 MB, including manifests and ZIP headers. If the replacement exceeds that budget, fails or yields no copies, the prior snapshot stays available. A completed partial batch with usable copies replaces it and shows the count. Download the previous package before regenerating if you need both. Releasing the snapshot and clearing the session each require confirmation. HEIC and RAW require local conversion before import, as described in the [guide](./guide/index.html#formats).

The Node suite generates 20 synthetic files, exercises the browser delivery module with the Sharp processor, and checks every ZIP entry against the source files and standalone manifests using `unzip`. The Playwright suite runs the canvas path separately. Set `SCREENSHOT_DIR=playwright-output/redesign` to keep the baseline captures separate.
