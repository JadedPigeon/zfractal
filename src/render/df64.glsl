// Double-float ("df64") arithmetic: a vec2 (hi, lo) of float32 values acting
// as one number with ~48 bits of precision. Mirrors src/render/df64.ts step
// for step; the unit tests check the algorithm there and selftest.html checks
// this GPU copy against JS doubles.
//
// Compilers may "simplify" these error-free transformations, e.g. turn
// (a + b) - a into b, which silently drops all the extra precision. Every
// step that is algebraically redundant goes through u_one, a uniform that is
// always 1.0 but which the compiler can't see through.
// Include after the precision statement. Callers must set u_one = 1.0.

uniform float u_one;

/** a + b = s + e exactly (Knuth's two-sum). */
vec2 df_twoSum(float a, float b) {
  float s = a + b;
  float v = s * u_one - a;
  float e = (a - (s - v) * u_one) + (b - v);
  return vec2(s, e);
}

/** Like df_twoSum, assuming |a| >= |b|. */
vec2 df_quickTwoSum(float a, float b) {
  float s = a + b;
  float e = b - (s * u_one - a);
  return vec2(s, e);
}

/** Split a float into two halves of 12 significant bits each (Dekker). */
vec2 df_split(float a) {
  float t = 4097.0 * a; // 2^12 + 1
  float hi = t * u_one - (t - a);
  return vec2(hi, a - hi);
}

/** a * b = p + e exactly. */
vec2 df_twoProd(float a, float b) {
  float p = a * b;
  vec2 A = df_split(a);
  vec2 B = df_split(b);
  float e = (((A.x * B.x - p) + A.x * B.y) + A.y * B.x) + A.y * B.y;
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
