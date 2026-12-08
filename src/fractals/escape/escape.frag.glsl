#version 300 es
// Escape-time fractal template. escapeRenderer.ts inserts these defines
// right after the #version line:
//   FORMULA   0 Mandelbrot, 1 Burning Ship, 2 Tricorn, 3 Multibrot
//   JULIA     0 = parameter plane (c = pixel), 1 = Julia set (z0 = pixel, c = u_c)
//   COLORING  0 smooth iterations, 1 distance estimate, 2 orbit trap, 3 stripe average
//   VALUES    1 = write raw Shade values (for recoloring) instead of colors
precision highp float;

uniform vec2 u_origin;       // lower-left corner of the target rectangle, device pixels
uniform vec2 u_resolution;   // size of the target rectangle, device pixels
uniform vec2 u_center;       // complex coordinates of the rectangle's center
uniform float u_upp;         // complex units per device pixel
uniform int u_maxIter;
uniform vec2 u_c;            // Julia constant
uniform float u_power;       // Multibrot exponent
uniform int u_aa;            // anti-aliasing: u_aa x u_aa samples per pixel

uniform sampler2D u_palette; // cyclic gradient, REPEAT-wrapped
uniform float u_colorScale;  // palette cycles per smoothed iteration
uniform float u_colorOffset;
uniform int u_colorMap;      // 0 linear, 1 sqrt, 2 log
uniform vec3 u_inside;       // color inside the set (and of edges in distance mode)
uniform float u_edgeWidth;   // distance mode: dark band width, pixels
uniform int u_trapShape;     // 0 point, 1 cross, 2 line, 3 circle
uniform vec2 u_trap;         // trap position
uniform float u_trapSize;    // circle radius
uniform float u_stripeDensity;

out vec4 outColor;

const float BAILOUT2 = 65536.0; // large bailout keeps smooth coloring smooth
const float LOG_BAILOUT = 5.545177444479562; // log(sqrt(BAILOUT2)) = log(256)

vec2 csq(vec2 z) { return vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y); }
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }

vec2 cpowr(vec2 z, float n) {
  float r2 = dot(z, z);
  if (r2 == 0.0) return vec2(0.0);
  float a = atan(z.y, z.x) * n;
  return pow(r2, 0.5 * n) * vec2(cos(a), sin(a));
}

vec2 iterate(vec2 z, vec2 c) {
#if FORMULA == 0
  return csq(z) + c;
#elif FORMULA == 1
  // Burning Ship, mirrored top-to-bottom so the ship sits upright with y up.
  vec2 a = abs(z);
  return vec2(a.x * a.x - a.y * a.y, -2.0 * a.x * a.y) + c;
#elif FORMULA == 2
  return csq(vec2(z.x, -z.y)) + c;
#else
  return cpowr(z, u_power) + c;
#endif
}

/**
 * Jacobian of iterate() with respect to z, as a 2x2 matrix (columns are the
 * derivatives along x and y). Burning Ship and Tricorn aren't complex-
 * differentiable, so a plain complex derivative wouldn't do.
 */
mat2 jacobian(vec2 z) {
#if FORMULA == 0
  return mat2(2.0 * z.x, 2.0 * z.y, -2.0 * z.y, 2.0 * z.x);
#elif FORMULA == 1
  vec2 a = abs(z);
  vec2 s = vec2(z.x < 0.0 ? -1.0 : 1.0, z.y < 0.0 ? -1.0 : 1.0);
  return mat2(2.0 * a.x * s.x, -2.0 * a.y * s.x, -2.0 * a.y * s.y, -2.0 * a.x * s.y);
#elif FORMULA == 2
  return mat2(2.0 * z.x, -2.0 * z.y, -2.0 * z.y, -2.0 * z.x);
#else
  // n * z^(n-1), as a rotation-and-scale matrix.
  vec2 d = u_power * cpowr(z, u_power - 1.0);
  return mat2(d.x, d.y, -d.y, d.x);
#endif
}

float degree() {
#if FORMULA == 3
  return u_power;
#else
  return 2.0;
#endif
}

vec3 paletteAt(float t) { return texture(u_palette, vec2(t, 0.5)).rgb; }

/** Smooth iteration count stretched by the chosen color map. */
float mapIter(float nu) {
  if (u_colorMap == 1) return sqrt(max(nu, 0.0)) * 8.0;
  if (u_colorMap == 2) return log(max(nu, 0.0) + 1.0) * 24.0;
  return nu;
}

float trapDistance(vec2 z) {
  vec2 d = z - u_trap;
  if (u_trapShape == 0) return length(d);
  if (u_trapShape == 1) return min(abs(d.x), abs(d.y));
  if (u_trapShape == 2) return abs(d.y);
  return abs(length(d) - u_trapSize);
}

/**
 * What a point looks like, before the palette offset is applied:
 *   t       palette position
 *   bright  multiplier on the palette color
 *   amount  0 = inside color, 1 = palette color (in between for edges)
 * Splitting it out lets the VALUES variant store these numbers once and
 * recolor them every frame while colors animate.
 */
struct Shade {
  float t;
  float bright;
  float amount;
};

const Shade INSIDE = Shade(0.0, 1.0, 0.0);

vec3 colorize(Shade s) {
  return mix(u_inside, paletteAt(s.t + u_colorOffset) * s.bright, s.amount);
}

/** Shade of a single point of the plane. */
Shade shade(vec2 p) {
#if JULIA
  vec2 z = p;
  vec2 c = u_c;
#else
  vec2 z = vec2(0.0);
  vec2 c = p;
#endif

#if FORMULA == 0 && !JULIA && COLORING != 2
  // Skip the main cardioid and the period-2 bulb: they never escape.
  // (Not for orbit traps, which color the inside too.)
  float xq = c.x - 0.25;
  float q = xq * xq + c.y * c.y;
  if (q * (q + xq) <= 0.25 * c.y * c.y || (c.x + 1.0) * (c.x + 1.0) + c.y * c.y <= 0.0625) {
    return INSIDE;
  }
#endif

#if COLORING == 1
  // Derivative of z with respect to the pixel's position.
#if JULIA
  mat2 J = mat2(1.0);
#else
  mat2 J = mat2(0.0);
#endif
#elif COLORING == 2
  float trapMin = 1e20;
#elif COLORING == 3
  float stripeSum = 0.0;
  float stripePrev = 0.0;
#endif

  float r2 = dot(z, z);
  int i = 0;
  for (; i < u_maxIter; i++) {
#if COLORING == 1
#if JULIA
    J = jacobian(z) * J;
#else
    J = jacobian(z) * J + mat2(1.0);
#endif
#endif
    z = iterate(z, c);
    r2 = dot(z, z);
#if COLORING == 2
    trapMin = min(trapMin, trapDistance(z));
#elif COLORING == 3
    stripePrev = stripeSum;
    stripeSum += 0.5 + 0.5 * sin(u_stripeDensity * atan(z.y, z.x));
#endif
    if (r2 > BAILOUT2) break;
  }

  bool escaped = i < u_maxIter;

#if COLORING == 2
  // Orbit trap: color by how close the orbit came to the trap shape.
  return Shade(-log2(trapMin + 1e-10) * 6.0 * u_colorScale, escaped ? 1.0 : 0.6, 1.0);
#else
  if (!escaped) return INSIDE;

  float logZ = 0.5 * log(r2);
  // Continuous ("smooth") iteration count: removes the banding between levels.
  float nu = float(i) + 1.0 - log2(logZ) / log2(degree());

#if COLORING == 3
  // Stripe average, blended between the last two partial averages so it
  // stays continuous across iteration boundaries.
  float n = float(i + 1);
  float avg = stripeSum / n;
  float avgPrev = n > 1.0 ? stripePrev / (n - 1.0) : avg;
  float frac = clamp(log2(logZ / LOG_BAILOUT) / log2(degree()), 0.0, 1.0);
  float stripe = mix(avg, avgPrev, frac);
  return Shade(stripe + mapIter(nu) * u_colorScale * 0.25, 1.0, 1.0);
#else
  float t = mapIter(nu) * u_colorScale;
#if COLORING == 1
  // Distance estimate to the set, d = |z| log|z| / |dz/dp|, in pixels.
  float jn = sqrt(0.5 * (dot(J[0], J[0]) + dot(J[1], J[1])));
  float distPx = (isinf(jn) || isnan(jn) || jn == 0.0) ? 0.0 : sqrt(r2) * logZ / jn / u_upp;
  return Shade(t, 1.0, clamp(sqrt(distPx / u_edgeWidth), 0.0, 1.0));
#else
  return Shade(t, 1.0, 1.0);
#endif
#endif
#endif
}

void main() {
  vec2 pixel = gl_FragCoord.xy - u_origin - 0.5 * u_resolution;
#if VALUES
  // One sample per pixel, stored raw (needs a float render target).
  Shade s = shade(u_center + pixel * u_upp);
  outColor = vec4(s.t, s.bright, s.amount, 1.0);
#else
  vec3 sum = vec3(0.0);
  float inv = 1.0 / float(u_aa);
  for (int sy = 0; sy < u_aa; sy++) {
    for (int sx = 0; sx < u_aa; sx++) {
      // Sub-pixel grid offsets in (-0.5, 0.5), centered in each cell.
      vec2 off = (vec2(float(sx), float(sy)) + 0.5) * inv - 0.5;
      sum += colorize(shade(u_center + (pixel + off) * u_upp));
    }
  }
  outColor = vec4(sum * inv * inv, 1.0);
#endif
}
