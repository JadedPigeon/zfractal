#version 300 es
// Escape-time fractal template. escapeRenderer.ts inserts these defines
// right after the #version line:
//   FORMULA  0 Mandelbrot, 1 Burning Ship, 2 Tricorn, 3 Multibrot
//   JULIA    0 = parameter plane (c = pixel), 1 = Julia set (z0 = pixel, c = u_c)
precision highp float;

uniform vec2 u_origin;       // lower-left corner of the target rectangle, device pixels
uniform vec2 u_resolution;   // size of the target rectangle, device pixels
uniform vec2 u_center;       // complex coordinates of the rectangle's center
uniform float u_upp;         // complex units per device pixel
uniform int u_maxIter;
uniform vec2 u_c;            // Julia constant
uniform float u_power;       // Multibrot exponent
uniform sampler2D u_palette; // cyclic gradient, REPEAT-wrapped
uniform float u_colorScale;  // palette cycles per smoothed iteration
uniform float u_colorOffset;
uniform int u_aa;            // anti-aliasing: u_aa x u_aa samples per pixel

out vec4 outColor;

const float BAILOUT2 = 65536.0; // large bailout keeps smooth coloring smooth

vec2 csq(vec2 z) { return vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y); }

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

float degree() {
#if FORMULA == 3
  return u_power;
#else
  return 2.0;
#endif
}

const vec3 INSIDE = vec3(0.0);

/** Color of a single point of the plane. */
vec3 shade(vec2 p) {
#if JULIA
  vec2 z = p;
  vec2 c = u_c;
#else
  vec2 z = vec2(0.0);
  vec2 c = p;
#endif

#if FORMULA == 0 && !JULIA
  // Skip the main cardioid and the period-2 bulb: they never escape.
  float xq = c.x - 0.25;
  float q = xq * xq + c.y * c.y;
  if (q * (q + xq) <= 0.25 * c.y * c.y || (c.x + 1.0) * (c.x + 1.0) + c.y * c.y <= 0.0625) {
    return INSIDE;
  }
#endif

  float r2 = dot(z, z);
  int i = 0;
  for (; i < u_maxIter; i++) {
    z = iterate(z, c);
    r2 = dot(z, z);
    if (r2 > BAILOUT2) break;
  }

  if (i >= u_maxIter) return INSIDE;

  // Continuous ("smooth") iteration count: removes the banding between levels.
  float nu = float(i) + 1.0 - log2(0.5 * log(r2)) / log2(degree());
  float t = nu * u_colorScale + u_colorOffset;
  return texture(u_palette, vec2(t, 0.5)).rgb;
}

void main() {
  vec2 pixel = gl_FragCoord.xy - u_origin - 0.5 * u_resolution;
  vec3 sum = vec3(0.0);
  float inv = 1.0 / float(u_aa);
  for (int sy = 0; sy < u_aa; sy++) {
    for (int sx = 0; sx < u_aa; sx++) {
      // Sub-pixel grid offsets in (-0.5, 0.5), centered in each cell.
      vec2 off = (vec2(float(sx), float(sy)) + 0.5) * inv - 0.5;
      sum += shade(u_center + (pixel + off) * u_upp);
    }
  }
  outColor = vec4(sum * inv * inv, 1.0);
}
