#version 300 es
// Palette color with a soft one-pixel edge; lines thinner than a pixel are
// faded by how much of the pixel they'd cover.
precision highp float;

uniform sampler2D u_palette;
uniform float u_offset;
uniform float u_halfWidth;

in float v_across;
in float v_color;
out vec4 outColor;

void main() {
  float core = max(u_halfWidth, 0.5);
  float edge = clamp(core + 0.5 - abs(v_across), 0.0, 1.0);
  float alpha = edge * min(1.0, 2.0 * u_halfWidth);
  vec3 color = texture(u_palette, vec2(v_color + u_offset, 0.5)).rgb;
  outColor = vec4(color, alpha);
}
