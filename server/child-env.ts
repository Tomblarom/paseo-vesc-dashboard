import { dirname } from "node:path";

/**
 * Minimal explicit child environment: temp HOME/XDG paths, no inherited
 * secrets. PATH is constructed, never inherited: the running runtime's own
 * node directory first (the bundled launcher is a node script with an
 * `env node` shebang, and daemon node locations vary), then the system
 * default directories.
 */
export function minimalChildEnv(tmpHome: string): NodeJS.ProcessEnv {
  const dirs = [dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"];
  return {
    PATH: [...new Set(dirs)].join(":"),
    HOME: tmpHome,
    TMPDIR: tmpHome,
    XDG_RUNTIME_DIR: tmpHome,
    XDG_CACHE_HOME: tmpHome,
    XDG_CONFIG_HOME: tmpHome,
    XDG_DATA_HOME: tmpHome,
  };
}
