# AFS Lift

A personal workout log for Android. App ID `af.design.lift`.
Every push to `main` builds a signed APK and publishes it as the latest GitHub release.
Obtainium tracks this repo's releases and installs updates.

## What's in it

- **Log**: day-by-day training log, sets of weight × reps (or reps, distance/time, time), set notes,
  workout notes, PR markers, "last time" hint, repeat a previous workout.
- **Rest timer**: starts on save (configurable per exercise), ±15 s, notification when the app is in the background.
- **Calendar**: month view with category-coloured dots.
- **Routines**: saved workouts with target sets; starting one fills the day with planned sets to tick off.
  Blank weights reuse whatever you lifted last time.
- **Progress**: per-exercise graphs (est. 1RM, max weight, volume, reps; distance, time, pace for cardio),
  rep-max records, recent PRs, weekly/yearly counts.
- **More**: body tracker (body weight, body fat, custom measurements), plate calculator, 1RM calculator,
  exercise library editor, FitNotes import, CSV export, full JSON backup/restore, settings (kg/lb, km/mi,
  default rest, bar and plates).

## Importing FitNotes data

More → Import from FitNotes accepts either:
- the FitNotes **backup file** (a SQLite database): workouts, routines, body weight, measurements, workout notes;
- the FitNotes **CSV export**: workouts only.

Re-importing the same file skips what's already there. Weights are stored in kg internally.

## Layout

```
index.html, src/          The app (Vite-built, vanilla JS)
  store.js                IndexedDB persistence + in-memory copy
  calc.js                 Pure logic: units, PRs, plates, CSV (tested)
  importers.js            FitNotes CSV/backup + AFS Lift backup import (sql.js reads backups)
  timer.js, native.js     Rest timer, Capacitor plugin wrappers
scripts/test-core.mjs     Runs before every build (`npm test`)
android/                  Capacitor Android project
```

Develop in a browser with `npm run dev`; everything except notifications, haptics and sharing works there.

## Never change

The signing key (GitHub secrets `ANDROID_KEYSTORE_*`), the `applicationId`, or the
`versionCode = run number` rule. Changing any of them breaks in-place updates.
