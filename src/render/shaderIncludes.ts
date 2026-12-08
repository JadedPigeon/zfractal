// Tiny "#include" for shaders: a line `//#include name` is replaced by the
// named library's source.

import df64 from './df64.glsl?raw';

const LIBRARIES: Record<string, string> = { df64 };

export function resolveIncludes(src: string): string {
  return src.replace(/^\/\/#include (\w+)[ \t]*$/gm, (_, name: string) => {
    const lib = LIBRARIES[name];
    if (lib === undefined) throw new Error(`Unknown shader include: ${name}`);
    return lib;
  });
}
