#version 300 es
// Newton and Nova fractals for p(z) = (z - r1)...(z - rn), up to 8 roots.
// newtonRenderer.ts inserts these defines right after the #version line:
//   NOVA      0 Newton: z <- z - a p/p'      (pixel = starting z)
//             1 Nova:   z <- z - a p/p' + c  (pixel = c, start just past root 1)
//   JULIA     Nova only: 1 = pixel is the starting z and c = u_c
//   COLORING  0 color by the root reached (Newton only), 1 by iteration count
// Uses p'/p = sum 1/(z - rk), so no polynomial coefficients are needed.
// newtonMath.ts has the same Newton iteration in JS (the test reference).
precision highp float;

uniform vec2 u_origin;       // lower-left corner of the target rectangle, device pixels
uniform vec2 u_resolution;   // size of the target rectangle, device pixels
uniform vec2 u_center;       // complex coordinates of the rectangle's center
uniform float u_upp;         // complex units per device pixel
uniform int u_maxIter;
uniform int u_aa;            // anti-aliasing: u_aa x u_aa samples per pixel

uniform vec2 u_roots[8];
uniform int u_nRoots;
uniform vec2 u_relax;        // relaxation factor a (complex)
uniform vec2 u_c;            // Nova Julia constant

uniform sampler2D u_palette; // cyclic gradient, REPEAT-wrapped
uniform float u_colorScale;  // palette cycles per iteration (by iteration count)
uniform float u_colorOffset;
uniform float u_shading;     // by root: how much slow convergence darkens
uniform vec3 u_inside;       // points that never converge

out vec4 outColor;

// Squared step (Nova) or distance to a root (Newton) that counts as arrived.
// Same value as CONVERGED2 in newtonMath.ts.
const float CONVERGED2 = 1e-9;
const float LOG_CONVERGED2 = -20.723265836946414; // log(1e-9)
const float DIVERGED2 = 1e12;

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cinv(vec2 b) { return vec2(b.x, -b.y) / dot(b, b); }

vec3 paletteAt(float t) { return texture(u_palette, vec2(t, 0.5)).rgb; }

/**
 * Fractional iteration count where the squared distance passed CONVERGED2,
 * from its last value above (prev2) and first below (cur2). Interpolating
 * in log space makes the count continuous across iteration boundaries.
 */
float smoothCount(int i, float prev2, float cur2) {
  float lp = log(prev2), lc = log(cur2);
  float f = lp > lc ? (lp - LOG_CONVERGED2) / (lp - lc) : 1.0;
  return max(0.0, float(i) - 1.0 + clamp(f, 0.0, 1.0));
}

vec3 colorAt(vec2 p) {
#if NOVA == 0
  // ---- Newton: which root does z = p go to, and how fast?
  vec2 z = p;
  float prev2 = 1e30;
  for (int i = 0; i < 100000; i++) {
    if (i >= u_maxIter) break;
    vec2 s = vec2(0.0);
    float best = 1e30;
    int which = 0;
    for (int k = 0; k < 8; k++) {
      if (k >= u_nRoots) break;
      vec2 d = z - u_roots[k];
      float d2 = dot(d, d);
      if (d2 < best) {
        best = d2;
        which = k;
      }
      s += vec2(d.x, -d.y) / d2;
    }
    if (best < CONVERGED2) {
      float n = smoothCount(i, prev2, best);
#if COLORING == 0
      return paletteAt(float(which) / float(u_nRoots) + u_colorOffset) * exp(-0.25 * u_shading * n);
#else
      return paletteAt(n * u_colorScale + u_colorOffset);
#endif
    }
    prev2 = best;
    z -= cmul(u_relax, cinv(s));
  }
  return u_inside;
#else
  // ---- Nova: iterate until the steps die out (an attracting fixed point).
#if JULIA
  vec2 c = u_c;
  vec2 z = p;
  int start = 0;
#else
  vec2 c = p;
  // Root 1 is a critical point of the Newton map; the first step from it
  // lands on root 1 + c (computing it directly would divide by zero).
  vec2 z = u_roots[0] + c;
  int start = 1;
#endif
  float prev2 = 1e30;
  for (int i = 0; i < 100000; i++) {
    if (i + start >= u_maxIter) break;
    vec2 s = vec2(0.0);
    for (int k = 0; k < 8; k++) {
      if (k >= u_nRoots) break;
      vec2 d = z - u_roots[k];
      s += vec2(d.x, -d.y) / dot(d, d);
    }
    vec2 step = c - cmul(u_relax, cinv(s));
    float step2 = dot(step, step);
    z += step;
    if (step2 < CONVERGED2) {
      float n = smoothCount(i + start, prev2, step2);
      return paletteAt(n * u_colorScale + u_colorOffset);
    }
    if (!(dot(z, z) < DIVERGED2)) break; // also catches NaN
    prev2 = step2;
  }
  return u_inside;
#endif
}

void main() {
  vec2 pixel = gl_FragCoord.xy - u_origin - 0.5 * u_resolution;
  vec3 sum = vec3(0.0);
  float inv = 1.0 / float(u_aa);
  for (int sy = 0; sy < u_aa; sy++) {
    for (int sx = 0; sx < u_aa; sx++) {
      // Sub-pixel grid offsets in (-0.5, 0.5), centered in each cell.
      vec2 off = (vec2(float(sx), float(sy)) + 0.5) * inv - 0.5;
      sum += colorAt(u_center + (pixel + off) * u_upp);
    }
  }
  outColor = vec4(sum * inv * inv, 1.0);
}
