# zfractal

A browser playground for exploring fractals, rendered on the GPU with WebGL2.
Zoom deep into the Mandelbrot set, open the Julia set behind any point, drag
the roots of a Newton fractal around, restyle everything, and save what you
find as a link, a bookmark or a high-resolution PNG.

## What it does

**Fractals**
- **Escape-time:** Mandelbrot, Burning Ship, Tricorn and Multibrot (zⁿ + c
  with any power from 2 to 8).
- **Julia sets** for each of them: a live preview follows the cursor, and one
  click (or J) opens it full screen.
- **Newton:** which root of a polynomial each point flows to under Newton's
  method. Up to 8 roots, dragged directly on the picture, with a complex
  relaxation factor.
- **Nova:** Newton's method plus c, with its own Julia sets.
- **Your own formulas:** type the next z in terms of z and c, e.g.
  `z^2 + sin(c)/c` or `abs(re(z^2)) + i*im(z^2) + c`, plus an optional
  starting value. It compiles to a shader as you type, mistakes are pointed
  out under the box, and every coloring mode works, distance estimation
  included (the derivatives are generated with the formula). Presets include
  Celtic, Perpendicular Burning Ship, Lambda, Magnet I and Sine.
- Planned: IFS (chaos game) and L-systems.

**Deep zoom**
- Switches automatically from 32-bit floats to double-float ("df64") math
  past about 10⁵x, which stays sharp to about 10¹³x. (Mandelbrot, Burning
  Ship and Tricorn; the others stay in 32-bit floats, good to about 10⁵x.)
- Some graphics drivers (Direct3D, which Firefox and Chrome use on Windows)
  silently break df64 math. The app tests this on startup and picks a
  formulation that survives the driver.
- While you move, it draws a quick draft (at reduced resolution if needed).
  When you stop, it sharpens in the background, in short slices, so the page
  stays responsive and the GPU never hits Windows' driver time limit.

**Color and style**
- Coloring by smooth iteration count, distance estimate (crisp edges), orbit
  traps (point, cross, line, circle) or stripe average.
- Palette presets plus a gradient editor: click to add a stop, drag to move,
  double-click to delete.
- Animated color cycling, cheap on the GPU because it only recolors stored
  values.
- Anti-aliasing up to 4×4 samples per pixel.

**Saving**
- The whole state lives in the URL, so any view can be shared or reloaded.
- Bookmarks with thumbnails, kept in your browser.
- PNG export at screen size, 1080p, 1440p, 4K or 8K, with progress and
  Cancel.

## Controls

| Action | How |
| --- | --- |
| Zoom toward the cursor | Scroll (or pinch) |
| Pan | Drag |
| Zoom in 2× on a point | Double-click (Shift+double-click zooms out) |
| Reset the view | R |
| Pin the Julia preview to the current point | Space |
| Open / leave the Julia set | J, or click the preview |
| Move a Newton root | Drag its numbered marker |
| Remove a Newton root | Double-click its marker |

Everything else is in the panel on the right.

## Running it

Needs [Node.js](https://nodejs.org/) and a browser with WebGL2 (any current
Firefox, Chrome, Edge or Safari). Mostly tested in Firefox on Windows.

```bash
npm install
npm run dev       # then open http://localhost:5173
npm run build     # type check + production build in dist/
```

## Tests

```bash
npm test          # unit tests (Vitest)
npm run test:e2e  # browser tests in headless Firefox
                  # (first time: npx playwright install firefox)
```

**GPU self-test:** with the dev server running, open
http://localhost:5173/selftest.html. It compiles and renders every shader
variant on your own GPU and checks that the render paths agree with each
other and with reference calculations on the CPU (for example, that Newton
basins land on the same roots, that df64 math reaches double precision, and
that typed versions of the built-in fractals draw the same pictures).
The headless browser tests use software rendering, so this page is the one
that catches graphics-driver quirks.

## How it's built

TypeScript + Vite, hand-written WebGL2 fragment shaders, and
[lil-gui](https://lil-gui.georgealways.com/) for the panel. No frameworks.

```
src/
  main.ts               app wiring: render scheduling, Julia preview, export
  core/                 view math, input, app state, URL state, bookmarks
  color/                palettes and the gradient editor
  fractals/formulas.ts  the list of fractals
  fractals/escape/      escape-time shader and renderer (incl. df64 deep zoom)
  fractals/newton/      Newton/Nova shader, renderer, root markers, CPU reference
  formula/              parser and GLSL generator for typed formulas, presets
  render/               WebGL helpers, df64 math, driver probe, progressive rendering
  ui/panel.ts           the side panel
  selftest.ts           the GPU self-test page
tests/                  unit tests
e2e/                    headless Firefox tests
```
