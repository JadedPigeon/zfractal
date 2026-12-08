#version 300 es
// Tone map for IFS pictures: hit counts and color sums (from the chaos game,
// an RG32F texture) -> log brightness -> palette color over the background.
// Mirrors toneMap() in chaos.ts, which the self-test compares it against.
//
// The texture may come from a different view or size than the screen (a
// half-size draft, or the view has moved since): u_scale and u_shift map
// this pixel into the texture's pixels, and counts are interpolated between
// the four nearest texels. When the views match, the mapping is exact and
// each pixel reads exactly its own texel.
precision highp float;
precision highp sampler2D;

uniform sampler2D u_acc;
uniform sampler2D u_palette;
uniform vec2 u_origin;     // frame's lower-left corner, in framebuffer pixels
uniform float u_scale;     // texture pixels per frame pixel
uniform vec2 u_shift;      // texture position of the frame's corner
uniform float u_white;     // hit count that counts as full brightness
uniform float u_range;     // dynamic range (RANGE in chaos.ts)
uniform float u_brightness;
uniform float u_invGamma;
uniform float u_offset;
uniform vec3 u_bg;

out vec4 outColor;

vec2 texel(ivec2 p, ivec2 size) {
  if (any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, size))) return vec2(0.0);
  return texelFetch(u_acc, p, 0).rg;
}

void main() {
  ivec2 size = textureSize(u_acc, 0);
  vec2 t = (gl_FragCoord.xy - u_origin) * u_scale + u_shift - 0.5;
  vec2 i0 = floor(t);
  vec2 f = t - i0;
  ivec2 p = ivec2(i0);
  vec2 s = mix(
    mix(texel(p, size), texel(p + ivec2(1, 0), size), f.x),
    mix(texel(p + ivec2(0, 1), size), texel(p + ivec2(1, 1), size), f.x),
    f.y);
  float hits = s.r;
  if (hits <= 0.0) {
    outColor = vec4(u_bg, 1.0);
    return;
  }
  float level = min(1.0, log(1.0 + u_range * hits / u_white) / log(1.0 + u_range));
  float a = pow(clamp(level * u_brightness, 0.0, 1.0), u_invGamma);
  vec3 color = texture(u_palette, vec2(s.g / hits + u_offset, 0.5)).rgb;
  outColor = vec4(mix(u_bg, color, a), 1.0);
}
