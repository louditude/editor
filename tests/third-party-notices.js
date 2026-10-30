/**
 * The licence rule of the build (scripts/third-party-notices.cjs): SPDX expressions a bundled
 * package may use. Run: node tests/third-party-notices.js
 */
import assert from "node:assert";
import { createRequire } from "node:module";

const { isAllowed } = createRequire(import.meta.url)("../scripts/third-party-notices.cjs");

for (const license of ["MIT", "ISC", "Apache-2.0", "BSD-3-Clause", "MPL-2.0", "LGPL-3.0", "LGPL-3.0-or-later", "(MIT OR GPL-3.0-or-later)", "(BSD-3-Clause OR GPL-2.0)", "(MIT AND Zlib)"]) {
  assert.ok(isAllowed(license), `${license} must be allowed`);
}

for (const license of ["", "GPL-3.0", "GPL-2.0-only", "AGPL-3.0", "(GPL-3.0 OR AGPL-3.0)", "(MIT AND GPL-3.0)", "SSPL-1.0", "UNLICENSED", "SEE LICENSE IN LICENSE.txt"]) {
  assert.ok(!isAllowed(license), `${license} must be refused`);
}

console.log("third-party-notices: OK");
