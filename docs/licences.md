# Licences

This page lists everything in this repository with its source and licence. The short version:

- **Code:** GNU AGPL version 3 only (`AGPL-3.0-only`), with an [additional permission](../ADDITIONAL-PERMISSION.md) for Google Play client libraries.
- **Data:** each data file has its own licence, listed below.
- **Fonts:** SIL Open Font License 1.1.
- **Names, icons and brand art:** not licensed, except the permissions in [TRADEMARKS.md](https://github.com/goose-flock/.github/blob/main/TRADEMARKS.md).
- **Documentation** (`README.md` and the Markdown files under `docs/`; not comments in source files): CC BY 4.0, except the names, the Goose Flock logo, app icons, splash art and screenshots showing them, which are not licensed (TRADEMARKS.md).

Copyright (C) 2026 Goose Data SRL, unless a row below says otherwise.

## Code

| What | Source | Licence |
|---|---|---|
| This app's source code | Goose Data SRL | [AGPL-3.0-only](../LICENSE) with the [Google Play additional permission](../ADDITIONAL-PERMISSION.md) |
| Shared Goose Flock packages (vendored in `vendor/goose/`) | Goose Data SRL (goose-ui-native, goose-tokens, goose-data-core, goose-flock-events, goose-flock-link, goose-app-icons). Source: https://github.com/goose-flock/packages | Apache-2.0, except the Goose Flock logo in `@goose/ui-native` (brand art, see its NOTICE) |
| npm dependencies | see `package.json` and `package-lock.json` | each package's own licence |

## Data

| What | Source | Licence |
|---|---|---|
| Repr exercise catalog (`assets/catalog/`) | Based on [free-exercise-db](https://github.com/yuhonas/free-exercise-db) by yuhonas and contributors | Names, equipment and muscles derive from the source (Unlicense, https://unlicense.org). The steps and cues are our own text, and our other edits and additions too: Goose Data SRL dedicates them under [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/). The old instruction text is no longer included in the catalogue or the app (removed in catalog version 11); see `assets/catalog/DATA-NOTICE.md` |

## Fonts

| What | Source | Licence |
|---|---|---|
| Archivo (font files `assets/fonts/*.ttf` inside the vendored `@goose/ui-native` package, `vendor/goose/goose-ui-native-*.tgz`) | [Omnibus-Type/Archivo](https://github.com/Omnibus-Type/Archivo), Copyright 2020 The Archivo Project Authors | SIL Open Font License 1.1 (text in `assets/fonts/OFL.txt` inside the same package) |

## Icons and brand

| What | Source | Licence |
|---|---|---|
| App name, the Goose Flock logo, app icon, splash and launch art (`assets/brand/`, `assets/icons/`, `assets/images/`) | Goose Data SRL | All rights reserved, except the permissions in [TRADEMARKS.md](https://github.com/goose-flock/.github/blob/main/TRADEMARKS.md) |

Forks must replace the app icon, the splash art and the Goose Flock logo, and use their own name and package id.

## Documentation

| What | Source | Licence |
|---|---|---|
| `README.md` and the Markdown files under `docs/` (not comments in source files) | Goose Data SRL | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), except the names, the Goose Flock logo, app icons, splash art and screenshots showing them, which are not licensed ([TRADEMARKS.md](https://github.com/goose-flock/.github/blob/main/TRADEMARKS.md)) |
