# Contributing

Thank you for helping. Bug reports, translations and code are all welcome.

## How this repository works

We develop the editor together with the game in a private repository. With every release this repository gets one commit with the new version. So:

- A pull request is not merged here with the button. When we take a change, we apply it on our side, it comes out with the next release, and we name you in the release notes unless you would rather not.
- For anything bigger than a fix, open an issue first, so you do not spend time on something we cannot take.

By sending a change you agree that it is published under the [MIT licence](LICENSE).

## Reporting a bug

Say which edition and version you use (it is next to the logo), your system, what you did, what happened and what you expected. Please do not attach recordings or scores you have no right to share; a short file of your own that shows the problem is best.

## Importers

This repository takes no importers for other companies' formats and services, and issues and pull requests should not link to them. An importer is a project of its own: see [docs/importers.md](docs/importers.md).

## Code

- Run `npm run lint` and `npm test` (see the [README](README.md)).
- Texts of the app live in `src/locales/<language>/`. Add a new one in English and in the languages you know; we add the rest. `npm run check:i18n` shows what is missing.
- `src/services/`, `src/utils/` and `src/stemEngine/` import nothing from Electron. What only the desktop app can do goes through `src/platform/` and `electron/preload.cjs`.
