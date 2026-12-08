# zfractal

A browser playground for exploring fractals: Mandelbrot and Julia sets, Newton basins, IFS and L-systems. Rendered on the GPU with WebGL2.

## Development

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # unit tests
npm run test:e2e  # browser tests in headless Firefox (first: npx playwright install firefox)
npm run build   # type check + production build in dist/
```

**GPU self-test:** with the dev server running, open
http://localhost:5173/selftest.html. It compiles and renders every shader
variant on your own GPU and checks that the render paths agree. The headless
browser tests use software rendering, so this page is the one that catches
graphics-driver quirks.

## Controls

- **Scroll** to zoom toward the cursor
- **Drag** to pan
- **Double-click** to zoom in 2x on a point (Shift+double-click zooms out)
- **R** resets the view
