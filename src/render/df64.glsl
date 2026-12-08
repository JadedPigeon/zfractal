// Double-float ("df64") arithmetic: a vec2 (hi, lo) of float32 values acting
// as one number with ~48 bits of precision. Mirrors src/render/df64.ts step
// for step; the unit tests check the algorithm there and the df64 probe
// (src/render/df64probe.ts) checks this GPU copy against JS doubles.
//
// Shader compilers can silently destroy the extra precision in two ways:
//  - algebra: turning (a + b) - a into b. Blocked by routing redundant steps
//    through u_one, a uniform that is always 1.0 but opaque to the compiler.
//  - fused multiply-add: computing x * y - z without rounding x * y first.
//    The split and two-product steps rely on that rounding.
// DF_GUARD picks how hard we defend (the probe finds one that works here):
//   0  algebra guards only
//   1  also forces the roundings that fused multiply-add would skip
//   2  level 1 plus extra u_one factors throughout (as in luma.gl's fp64)
// Include after the precision statement. Callers must set u_one = 1.0.

#ifndef DF_GUARD
#define DF_GUARD 1
#endif

uniform float u_one;

/** a + b = s + e exactly (Knuth's two-sum). */
vec2 df_twoSum(float a, float b) {
  float s = a + b;
#if DF_GUARD >= 2
  float v = (s * u_one - a) * u_one;
  float e = (a - (s - v) * u_one) * u_one * u_one * u_one + (b - v);
#else
  float v = s * u_one - a;
  float e = (a - (s - v) * u_one) + (b - v);
#endif
  return vec2(s, e);
}

/** Like df_twoSum, assuming |a| >= |b|. */
vec2 df_quickTwoSum(float a, float b) {
  float s = a + b;
#if DF_GUARD >= 2
  float e = b - (s * u_one - a) * u_one;
#else
  float e = b - (s * u_one - a);
#endif
  return vec2(s, e);
}

/** Split a float into two halves of 12 significant bits each (Dekker). */
vec2 df_split(float a) {
  float t = 4097.0 * a; // 2^12 + 1
#if DF_GUARD >= 1
  // Every use of t goes through u_one, so a fused multiply-add can't use the
  // unrounded 4097 * a in place of t.
  float hi = t * u_one - (t * u_one - a);
  float lo = a * u_one - hi;
#else
  float hi = t * u_one - (t - a);
  float lo = a - hi;
#endif
  return vec2(hi, lo);
}

/** a * b = p + e exactly. */
vec2 df_twoProd(float a, float b) {
  float p = a * b;
  vec2 A = df_split(a);
  vec2 B = df_split(b);
#if DF_GUARD >= 1
  // p * u_one: the subtraction must use the rounded product, not a * b fused in.
  float e = (((A.x * B.x - p * u_one) + A.x * B.y) + A.y * B.x) + A.y * B.y;
#else
  float e = (((A.x * B.x - p) + A.x * B.y) + A.y * B.x) + A.y * B.y;
#endif
  return vec2(p, e);
}

vec2 df_add(vec2 a, vec2 b) {
  vec2 s = df_twoSum(a.x, b.x);
  vec2 t = df_twoSum(a.y, b.y);
  s = df_quickTwoSum(s.x, s.y + t.x);
  return df_quickTwoSum(s.x, s.y + t.y);
}

vec2 df_sub(vec2 a, vec2 b) { return df_add(a, -b); }

vec2 df_mul(vec2 a, vec2 b) {
  vec2 p = df_twoProd(a.x, b.x);
  p.y += a.x * b.y + a.y * b.x;
  return df_quickTwoSum(p.x, p.y);
}

/** |a| for a df number (the sign lives in hi). */
vec2 df_abs(vec2 a) { return a.x < 0.0 ? -a : a; }

// Complex numbers in df64: vec4(re.hi, re.lo, im.hi, im.lo).

vec4 dfc_add(vec4 a, vec4 b) { return vec4(df_add(a.xy, b.xy), df_add(a.zw, b.zw)); }

/** z^2 = (x^2 - y^2) + 2xy i */
vec4 dfc_sqr(vec4 z) {
  vec2 xy = df_mul(z.xy, z.zw);
  return vec4(df_sub(df_mul(z.xy, z.xy), df_mul(z.zw, z.zw)), df_add(xy, xy));
}

/** The float32 approximation of a df complex number. */
vec2 dfc_approx(vec4 z) { return vec2(z.x + z.y, z.z + z.w); }
