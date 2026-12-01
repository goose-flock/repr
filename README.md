# Repr

Repr is a workout app for Android. You can log any workout: strength, bodyweight, intervals or runs. A coach engine plans
your week and adapts it after each session. It runs on the phone, works offline and is free. Goosie, the Goose Flock's AI assistant, is an optional hosted feature, part of Honk (not on sale yet).

## Status

In development. Android first. Package `com.repr.app`. Official builds: not published yet.

## Build from source

Requirements: Node.js 22.18 or newer (the tests use `node:sqlite` and the catalog script runs TypeScript directly),
npm, and for Android builds a JDK and the Android SDK.

```sh
npm ci
npx expo run:android      # debug build on a connected device or emulator
npm test                  # unit tests (vitest)
npm run typecheck
npm run lint
```

Release builds: `npm run build:apk` (standalone test APK) and `npm run build:aab` (Android App Bundle). Both read
`JAVA_HOME` and `ANDROID_HOME` from the environment and are signed with the debug keystore; a debug-signed AAB cannot be uploaded to Google Play. `versionCode` is a manual integer in `app.json`.

## Layout

`src/app` holds the screens (Expo Router), `src/features` the feature code, `src/data` the SQLite data layer, catalog and
sync client, `src/coach` the deterministic coach engine, `src/honk` and `src/goosie` the optional Goosie chat, `src/auth`
sign-in, `src/memory` what Goosie remembers, `src/ui` shared interface components and `src/flock` the exchange with Runr. `modules/` has a local native module, `vendor/` the Goose Flock
packages Repr depends on, `assets/catalog` the bundled exercise catalog and `scripts/` the build and catalog tools.

More in `docs/`: [data model](docs/data-model.md), [data layer](docs/README-data.md), [sync](docs/sync.md),
[coach engine](docs/COACH.md) and [how to use it](docs/README-coach.md), [Goosie chat](docs/honk-chat.md),
[Runr exchange](docs/flock-runr.md), [exercise catalog](docs/catalog.md), [HTTP contract](docs/api.md), [native sign-in](docs/native-auth.md).

## Privacy

Your data stays on the phone. If you use Goosie, your messages and the training context it needs are sent to an AI model, as the consent screen in the app explains. Sync to our servers is built but not switched on yet.

## Contributing

See the [contributing guide](https://github.com/goose-flock/.github/blob/main/CONTRIBUTING.md). Contributions are accepted under a [contributor licence agreement](https://github.com/goose-flock/.github/blob/main/CLA.md).

## Licence

Repr is free software, licensed under the [GNU Affero General Public License version 3 only](LICENSE) (`AGPL-3.0-only`). Copyright (C) 2026 Goose Data SRL.

An [additional permission](ADDITIONAL-PERMISSION.md) allows the app to be combined with Google Play client libraries, such as the Play Billing Library; you may remove it from copies you distribute.

The name Repr, The Goose Flock name and logo, and the app icon belong to Goose Data SRL and are not covered by the licence: forks must use their own name, icon and package id ([TRADEMARKS.md](https://github.com/goose-flock/.github/blob/main/TRADEMARKS.md)).

Data files, fonts and third-party material have their own licences, and the documentation is CC BY 4.0 except the names, the Goose Flock logo, app icons, splash art and screenshots showing them, which are not licensed (TRADEMARKS.md): see [docs/licences.md](docs/licences.md).

Self-built and forked builds: community support only.
