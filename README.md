# Bucky Laser

**English** · [Português](README.pt-BR.md) · [Español](README.es.md)

A free desktop app to draw, engrave and cut with GRBL diode lasers. Windows, works offline, in English, Portuguese and Spanish.

![Bucky Laser with a drawing, layers and the simulator connected](docs/screenshot.png)

## What it does

- Imports SVG, PDF, AI, PNG, JPG and BMP; draws shapes and text with the fonts on your computer.
- Layers with line, dashed, fill and image modes, each with its own speed, power and passes.
- Photos with several dithering methods, image tracing, QR codes and barcodes.
- Names and numbers from a list, copies in a grid or circle, nesting, warping, combining shapes.
- Edit lines: move and curve segments, trim, join loose ends, round or cut corners, measure.
- Finger-joint boxes, inlays, textures and living hinges (checked by calculation, not yet cut in wood).
- Kerf compensation, tabs, perforation, air assist and rotary.
- Material test grids and a material library.
- Framing, saved origin, timed job simulation with a playback bar, time estimate, pause and stop, and resuming near where a job stopped.
- A built-in simulator to try everything without a laser.

## Safety

A diode laser can blind you and start fires. Wear glasses rated for your laser's wavelength, ventilate, keep an extinguisher at hand and **never leave the machine alone while it runs**. Never cut PVC or vinyl: they release toxic gas. Keep your hand near the power switch: software can fail, and if the USB cable drops the app can no longer turn the laser off.

## Project status

This is a hobby project, made by one person in their free time, and it is still young. So far it has been used on a single real machine: a diode laser with an MKS DLC32 board (GRBL 1.1h). Other GRBL boards should work, but have not been tested. On that machine, moves above 5700 mm/min and jobs in the first minute after connecting sometimes failed; the cause is unknown. The app waits 30 seconds after connecting, and you can change or turn that off in **Options**.

Start with the simulator, then frame with the laser off, and test on scrap.

## Build it

You need [Node.js](https://nodejs.org), [Rust](https://rustup.rs) and the [Tauri requirements for Windows](https://v2.tauri.app/start/prerequisites/).

```powershell
cd app
npm install
npm run tauri dev     # run
npm run tauri build   # make the installer
```

If the linker complains about long paths, set `$env:CARGO_TARGET_DIR = "C:\t\laser-target"` first.

Tests:

```powershell
cargo test -p laser_core                      # core
cd app; npx playwright install chromium; npx playwright test   # interface
```

## How it is organized

| Folder | What is in it |
| --- | --- |
| `core/` | Rust: importing, planning, GCode and talking to GRBL. No interface code. |
| `app/src/` | The interface, in React and TypeScript. |
| `app/src-tauri/` | Connects the two with Tauri. |
| `app/e2e/` | Interface tests. |

The code and comments are in Portuguese.

## Help translate

Translations live in `app/src/i18n/en.json` and `es.json`: the Portuguese text on the left, the translation on the right. `npm run idiomas`, inside `app/`, lists anything missing. Corrections from native speakers are very welcome, above all in the safety messages.

## License

[GPL-3.0](LICENSE). You may use, change and share it, including commercially; if you distribute a changed version, you must share its source under the same license. There is no warranty. The libraries it uses, and their licenses, are listed in [`TERCEIROS.txt`](app/src-tauri/licencas/TERCEIROS.txt).
