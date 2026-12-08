// Shader source helpers: a tiny "#include" (a line `//#include name` is
// replaced by the named library) and #define injection after #version.

import df64 from './df64.glsl?raw';

const LIBRARIES: Record<string, string> = { df64 };

export function resolveIncludes(src: string): string {
  return src.replace(/^\/\/#include (\w+)[ \t]*$/gm, (_, name: string) => {
    const lib = LIBRARIES[name];
    if (lib === undefined) throw new Error(`Unknown shader include: ${name}`);
    return lib;
  });
}

/** Insert `#define NAME value` lines right after the #version line. */
export function withDefines(src: string, defines: Record<string, string | number>): string {
  const lines = Object.entries(defines)
    .map(([k, v]) => `#define ${k} ${v}\n`)
    .join('');
  return src.replace(/^(#version[^\n]*\n)/, `$1${lines}`);
}

/** Defines plus includes: the usual way to build a shader from a template. */
export function buildShader(src: string, defines: Record<string, string | number> = {}): string {
  return resolveIncludes(withDefines(src, defines));
}
