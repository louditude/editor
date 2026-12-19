# Example importer for the Louditude Music Editor

An importer teaches the [Louditude Music Editor](https://github.com/louditude/editor) to read a file it does not know. This one reads a tune in [ABC notation](https://abcnotation.com) and makes a piano part with a simple recording to play along with. Copy it and make your own.

**The full guide, with everything an importer can do: [the importer guide](https://github.com/louditude/editor/blob/main/docs/importers.md).**

## Files

| File | What |
|---|---|
| `manifest.json` | Name, version, and which files it takes |
| `importer.js` | The importer |
| `example.abc` | A tune to try it on |
| `pack.mjs`, `packageFormat.mjs` | Pack and sign it. From the editor, no packages to install |
| `test.cjs` | `node test.cjs`: checks the reading of ABC without the editor |

## Make your own

You need Node.js 18 or newer.

1. Copy these files into a new repository.
2. In `manifest.json`, change `id` (`yourname.something-import`), `name`, `author`, `description` and `imports`. The `id` never changes after that.
3. Write your own `importer.js`.
4. Make a signing key, once, **outside the repository**, and keep a copy of it. Without the key you can never update your importer.

   ```bash
   node pack.mjs keygen ../my-importer.pem
   ```

5. Pack it:

   ```bash
   node pack.mjs pack . --key ../my-importer.pem
   ```

   This writes `<id>.ltimporter` and `louditude-importer.json`.
6. Try it: drop the `.ltimporter` file on the editor's start page.
7. Publish it: commit both packed files to the root of your repository. Players paste the repository's address into **Import → Add importer**.

For an update, raise `version` in `manifest.json`, pack and push again.

## Licence

[MIT](LICENSE). What you make from this example is yours, under any licence you like. The name "Louditude" and the logo are not part of it: give your importer a name of its own.
