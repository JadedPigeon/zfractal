# zfractal

![Four pictures made with zfractal: a zoom into the Mandelbrot set, a deeper zoom around a tiny copy of it, the Barnsley fern (IFS) and an L-system plant](docs/banner-4.png)

A browser playground for exploring fractals, rendered on the GPU with WebGL2.
Zoom deep into the Mandelbrot set, open the Julia set behind any point, drag
the roots of a Newton fractal around, restyle everything, and save what you
find as a link, a bookmark or a high-resolution PNG.

**Try it:** <https://jadedpigeon.github.io/zfractal/> (needs a browser with
WebGL2). The GPU self-test is there too, at
[selftest.html](https://jadedpigeon.github.io/zfractal/selftest.html): it
checks every shader on your own graphics card.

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
- **IFS (chaos game):** a few affine maps applied at random build up the
  attractor as a density image with a soft, glowing look: brightness follows
  the log of how often each pixel is hit, and each map tints the points it
  moves. Presets: Sierpinski triangle and carpet, Barnsley fern, maple leaf,
  Heighway dragon, Lévy C curve. Each map shows as the image of the dashed
  reference square; drag its corners, its diamond corner (turn and resize)
  or its center to reshape the fractal live. Up to 10 maps, with
  probabilities by area or set by hand.
- **L-systems:** type an axiom and rewriting rules (like `F = F+F--F+F`),
  set the angle, starting direction and depth, and a turtle draws the
  result as smooth lines, colored along the path or by branch depth. It
  redraws as you type; mistakes are pointed out under the box while the last
  good drawing stays. Presets: Koch snowflake, Heighway dragon, Hilbert,
  Gosper and Sierpinski arrowhead curves, Lévy C curve, and three plants.
  A line limit (100 thousand to 4 million) keeps the browser responsive: if
  a depth would need more lines, the deepest depth that fits is drawn and
  the corner text says so.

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

**IFS rendering**
- The chaos game runs in a Web Worker (tens of millions of points a second
  on one CPU core), so the page stays smooth. While you drag, it shows quick
  low-resolution drafts, sized so they're soft rather than speckled, which
  sharpen if you hold still; when you let go, it sharpens, replacing the whole
  picture each time (never half drawn), and stops by itself once the picture
  stops changing, or after 12 seconds of work (deep zooms, where few points
  land in view, may stay a little grainy).
- The GPU only turns hit counts into colors, so changing the palette,
  brightness or gamma is instant and doesn't restart anything.
- Exports run their own chaos game at the export size.

**L-system rendering**
- The rewritten string is never built: line counts per depth are worked out
  by counting, and the turtle walks the rules with a stack. A million lines
  take a fraction of a second on the CPU, and only when the text, angle or
  depth changes.
- The lines go to the GPU once; panning and zooming only redraw them, at full
  resolution, as anti-aliased quads. Line width is in screen pixels, and
  exports keep the same proportions at any size.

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
| Pick an IFS map to edit | Click inside its outline |
| Reshape an IFS map | Drag a round corner (stretch, skew), the diamond (turn, resize) or the square (move) |

Everything else is in the panel on the right.

## Running it

Needs [Node.js](https://nodejs.org/) and a browser with WebGL2 (any current
Firefox, Chrome, Edge or Safari). Mostly tested in Firefox on Windows.

```bash
npm install
npm run dev       # then open http://localhost:5173
npm run build     # type check + production build in dist/
```

Every push to `main` deploys to GitHub Pages
([.github/workflows/pages.yml](.github/workflows/pages.yml)). That uses
`npm run build:pages`, the same build served under `/zfractal/`; try it
locally with `npm run preview:pages`.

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
basins land on the same roots, that df64 math reaches double precision,
that typed versions of the built-in fractals draw the same pictures, that
IFS pictures colored on the GPU match the CPU-colored export, and that
L-system lines match a CPU drawing of the same lines).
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
  fractals/ifs/         maps and presets, chaos game, worker, tone map, map editor
  fractals/lsystem/     rule parser, turtle, presets, instanced line renderer
  formula/              parser and GLSL generator for typed formulas, presets
  render/               WebGL helpers, df64 math, driver probe, progressive rendering
  ui/                   the side panel, formula and L-system text editors
  selftest.ts           the GPU self-test page
tests/                  unit tests
e2e/                    headless Firefox tests
```
