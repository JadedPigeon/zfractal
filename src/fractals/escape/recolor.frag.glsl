#version 300 es
// Turns stored Shade values (see escape.frag.glsl, VALUES variant) into
// colors. Costs one texture read per pixel, so palette animation is cheap.
precision highp float;

uniform sampler2D u_values;  // RGBA32F: t, bright, amount
uniform sampler2D u_palette;
uniform vec3 u_inside;
uniform float u_colorOffset;

out vec4 outColor;

void main() {
  vec4 v = texelFetch(u_values, ivec2(gl_FragCoord.xy), 0);
  vec3 col = texture(u_palette, vec2(v.x + u_colorOffset, 0.5)).rgb * v.y;
  outColor = vec4(mix(u_inside, col, v.z), 1.0);
}
