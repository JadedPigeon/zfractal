#version 300 es
precision highp float;

uniform vec2 u_resolution;   // device pixels
uniform vec2 u_center;       // complex coordinates of the viewport center
uniform float u_upp;         // complex units per device pixel
uniform int u_maxIter;
uniform sampler2D u_palette; // cyclic gradient, REPEAT-wrapped
uniform float u_colorScale;  // palette cycles per smoothed iteration
uniform float u_colorOffset;

out vec4 outColor;

const float BAILOUT2 = 65536.0; // large bailout keeps smooth coloring smooth

void main() {
  vec2 c = u_center + (gl_FragCoord.xy - 0.5 * u_resolution) * u_upp;

  // Skip the main cardioid and the period-2 bulb: they never escape.
  float xq = c.x - 0.25;
  float q = xq * xq + c.y * c.y;
  if (q * (q + xq) <= 0.25 * c.y * c.y || (c.x + 1.0) * (c.x + 1.0) + c.y * c.y <= 0.0625) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec2 z = vec2(0.0);
  float r2 = 0.0;
  int i = 0;
  for (; i < u_maxIter; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    r2 = dot(z, z);
    if (r2 > BAILOUT2) break;
  }

  if (i >= u_maxIter) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Continuous ("smooth") iteration count: removes the banding between levels.
  float nu = float(i) + 1.0 - log2(0.5 * log(r2));
  float t = nu * u_colorScale + u_colorOffset;
  outColor = vec4(texture(u_palette, vec2(t, 0.5)).rgb, 1.0);
}
