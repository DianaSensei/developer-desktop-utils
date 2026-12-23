import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';

const SUFFIXES = process.platform === 'win32' ? ['.exe', ''] : [''];

/// Absolute path of the first executable called `name` on PATH, instead of
/// handing execFileSync a bare command name for the OS to look up (SonarCloud
/// javascript:S4036 — "make sure the PATH variable only contains fixed,
/// unwriteable directories"; a bare name trusts every directory on PATH
/// equally, whereas this only trusts whichever one actually has it).
export function resolveExecutable(name) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const suffix of SUFFIXES) {
      const candidate = join(dir, name + suffix);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Not here; try the next one.
      }
    }
  }
  throw new Error(`\`${name}\` not found on PATH`);
}
