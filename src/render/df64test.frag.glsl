#version 300 es
// Precision probe for selftest.html: runs df64 operations on inputs from a
// float texture and writes the df results, which JS compares against doubles.
precision highp float;

//#include df64

uniform sampler2D u_in;  // RGBA32F, one test case per texel
uniform int u_mode;      // 0: (a+b, a*b)  1: (a-b, a*a)  2: Mandelbrot orbit of c = texel
// Orbit length. A uniform, not a constant, so Direct3D's compiler can't unroll
// the loop into 50 copies (that made each probe take ~4 s to compile).
uniform int u_iters;

out vec4 outValue;

void main() {
  vec4 v = texelFetch(u_in, ivec2(gl_FragCoord.xy), 0);
  if (u_mode == 0) {
    outValue = vec4(df_add(v.xy, v.zw), df_mul(v.xy, v.zw));
  } else if (u_mode == 1) {
    outValue = vec4(df_sub(v.xy, v.zw), df_mul(v.xy, v.xy));
  } else {
    vec4 z = vec4(0.0);
    for (int i = 0; i < u_iters; i++) z = dfc_add(dfc_sqr(z), v);
    outValue = z;
  }
}
