# Contributing

Thank you for helping. GFO is small on purpose, so please read this before opening a pull request.

## Principles

- **The safety guarantees come first.** Changes that add destructive operations (delete, overwrite, copy-and-delete) will not be accepted.
- **Few dependencies.** New runtime dependencies need a strong reason.
- **Tests for every behaviour change**, especially anything touching path handling (`src/jail.js`) or execution (`src/ops.js`).

## Workflow

1. Open an issue first for anything larger than a small fix, so we can agree on the approach.
2. Fork, create a branch, make your change.
3. Run `npm test` – it must pass on your platform. CI runs Windows, macOS and Linux.
4. Update `CHANGELOG.md` under "Unreleased".
5. Open a pull request with a clear description of what changes and why.

Code style: modern JavaScript (ES modules), no build step, British English in documentation and user-facing text.

## Developer Certificate of Origin

Every commit must be signed off, certifying that you wrote the change or otherwise have the right to submit it under the project licence ([Developer Certificate of Origin 1.1](https://developercertificate.org/)):

```sh
git commit -s -m "Fix path check for ..."
```

This adds a line such as `Signed-off-by: Your Name <you@example.com>` to the commit message.

## Licence

By contributing, you agree that your contributions are licensed under the Apache License, Version 2.0.
