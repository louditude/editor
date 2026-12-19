'use strict'

// Public halves of the keys that sign the official editor packs: first = primary, second = backup.
// A shell trusts a manifest signed by either. Docs: docs/architecture/updates.md § Keys.
exports.PUBLIC_KEYS = [
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAFKGabtbcpGsohK/4JE38GzvP/5OuaB+8e4QCWmY1la8=\n-----END PUBLIC KEY-----",
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAMpQWOmYqBwyTtrn4lxrKkKY5e/vl4DektWqUMQeYebg=\n-----END PUBLIC KEY-----"
]
