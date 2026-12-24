# Contributing to Pane

Thanks for your interest in Pane! Bug reports, ideas, documentation fixes and code are all welcome,
whether it's your first open-source contribution or your hundredth.

## Ways to help

- **Report a bug.** Open an issue with the **Bug report** form. Steps to reproduce, your macOS version
  and your Pane version help a lot.
- **Suggest a feature.** Use the **Feature request** form. Pane's goal is to feel like Windows 11 File
  Explorer on a Mac, so ideas that bring familiar Explorer behaviour, or fix things people find
  frustrating in Finder, fit best.
- **Pick up an issue.** Issues labelled `good first issue` are small and well described. Issues labelled
  `help wanted` are ones the maintainer would especially like help with. Comment on an issue before you
  start, so two people don't work on the same thing.
- **Improve the docs.** Fixes to the README, the website (`docs/index.html`) or code comments are welcome.

For anything bigger than a small fix, please open an issue first and describe what you plan to do. It's
much easier to agree on the approach before the code is written.

## Setting up

You need a Mac with the Xcode Command Line Tools (`xcode-select --install`), [Rust](https://rustup.rs)
and [Node.js](https://nodejs.org) (LTS).

```bash
git clone https://github.com/<your-username>/pane.git
cd pane
npm install
npm run tauri dev    # runs Pane with live reload
```

`npm run dev` opens only the interface in a browser at http://localhost:1420, with sample files and no
Rust needed. It's the quickest way to work on design and layout.

See **Project layout** in the [README](README.md#project-layout) for where things live.

## Making a change

1. **Fork** the repository and create a branch from `main`, named after the change
   (for example `fix-rename-focus` or `add-tab-colours`).
2. Make your change. Keep each pull request to one fix or feature.
3. Run the same checks CI runs:

   ```bash
   npm run build                        # TypeScript type-check and interface build
   cd src-tauri && cargo test --locked  # Rust build and tests
   ```

4. Try it in the real app with `npm run tauri dev`, in both light and dark mode.
5. Open a **pull request** against `main` and fill in the checklist.

The **CI** check builds Pane on macOS for every pull request. It needs to pass before a pull request
can be merged.

## Guidelines

- **Match the existing style.** TypeScript and React with Fluent UI on the front end; Rust on the back end.
  Format Rust with `cargo fmt`.
- **Feel like Explorer.** New features should use the keyboard shortcuts, wording and behaviour Windows
  users already know.
- **Never lose files.** Anything that moves, deletes or overwrites files must be safe: use the Trash,
  verify copies before removing originals, and ask before replacing.
- **Add tests** for new Rust logic where practical, next to the code in `src-tauri/src/`.
- **Don't change version numbers or `CHANGELOG.md`.** The maintainer does that when making a release.
- **Write clear commit messages**, for example `Fix rename losing focus after F2`.

## Reviews

The maintainer reviews pull requests as time allows, usually within a week. You may be asked for
changes; that's a normal part of review. Once a pull request is merged, it ships in the next release
and you'll appear in the repository's contributors.

## Code of conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
