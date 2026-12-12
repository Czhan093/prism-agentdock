"use strict";
const path = require("node:path");

/** The portable launcher reports its original location, not its TEMP extraction path. */
function portableProfile(env = process.env, argv = process.argv) {
  if (!env.PORTABLE_EXECUTABLE_DIR?.trim()) return null;
  // Preserve explicit, isolated profiles used by desktop acceptance tests.
  if (argv.some((arg) => arg === "--user-data-dir" || arg.startsWith("--user-data-dir="))) return null;
  return path.join(path.resolve(env.PORTABLE_EXECUTABLE_DIR), "user-data");
}

module.exports = { portableProfile };
