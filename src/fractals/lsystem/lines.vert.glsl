#version 300 es
// One quad per line (instanced): the line's two ends, widened to the line
// width plus a pixel of soft edge, with square caps so joints close up.
precision highp float;

layout(location = 0) in vec4 a_ends;   // x0, y0, x1, y1 in frame coordinates
layout(location = 1) in vec2 a_color;  // position along the path, branch depth (0..1)

uniform vec2 u_center;     // frame point at the middle of `frame`
uniform float u_upp;       // frame units per pixel
uniform vec2 u_frameSize;  // pixels
uniform float u_halfWidth; // pixels
uniform int u_coloring;    // 0 = along the path, 1 = by branch depth
uniform float u_span;      // how much of the palette the colors run through

out float v_across;  // signed distance from the line's middle, in pixels
out float v_color;

void main() {
  vec2 p0 = (a_ends.xy - u_center) / u_upp;
  vec2 p1 = (a_ends.zw - u_center) / u_upp;
  vec2 d = p1 - p0;
  float len = length(d);
  vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  // Thin lines are drawn 1 px wide and faded instead (see the fragment shader).
  float core = max(u_halfWidth, 0.5);
  float outer = core + 0.5;
  float along = float(gl_VertexID & 1);
  float side = float(gl_VertexID >> 1) * 2.0 - 1.0;
  vec2 p = mix(p0, p1, along) + dir * (along * 2.0 - 1.0) * core + normal * side * outer;
  v_across = side * outer;
  v_color = u_span * (u_coloring == 0 ? a_color.x : a_color.y);
  gl_Position = vec4(p / (0.5 * u_frameSize), 0.0, 1.0);
}
