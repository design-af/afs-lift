# AFS Lift

A personal workout log for Android. App ID `af.design.lift`.
Every push to `main` builds a signed APK and publishes it as the latest GitHub release.
Obtainium tracks this repo's releases and installs updates.

## What's in it

- **Log**: day-by-day training log, sets of weight × reps (or reps, distance/time, time), set notes,
  workout notes, PR markers, "last time" hint, repeat a previous workout.
- **Rest timer**: starts on save (configurable per exercise), ±15 s, notification when the app is in the background.
- **Calendar**: month view with category-coloured dots. Build the program out for any number of weeks with rest days after the program days you choose, push it back or pull it in by days, or make a day rest or delete it in one tap.
- **Routines**: saved workouts with target sets; starting one fills the day with planned sets to tick off.
  Blank weights reuse whatever you lifted last time.
- **Progress**: per-exercise graphs (est. 1RM, max weight, volume, reps; distance, time, pace for cardio),
  rep-max records, recent PRs, weekly/yearly counts.
- **More**: body tracker (body weight, body fat, custom measurements), plate calculator, 1RM calculator,
  exercise library editor, FitNotes import, CSV export, full JSON backup/restore, settings (kg/lb, km/mi,
  default rest, bar and plates).

## Also

- **Set types**: working, warm-up (never counted in stats or progression) and drop sets; one-tap warm-up ramps.
- **Supersets**: link exercises for a day (or give program items the same letter); saving a set moves you to the next exercise and rests after the last.
- **Program prescriptions**: weight with linear / rep-range progression, % of a training max (TM rises when you hit every rep), or an RPE target (weight estimated from your recent best). Phases scale weights and set reps for a range of weeks; deload weeks too.
- **Set blocks**: one exercise in a program can hold several groups of sets (e.g. a top set and back-offs), each progressing on its own. Targets come from, in order: a % of an earlier block as lifted today, that block's own last result, then your RPE-aware estimated max.
- **Folding**: a finished exercise folds when the next set is logged on another one, and all of them once the workout is complete; in the Macros log, hours fold once they've passed. What you open or fold yourself holds.
- **Swap exercise** for one workout or the rest of a program run.
- **RPE / RIR** per set, **sets per muscle group**, **week streak**, **weekly report**.
- **Body**: 7-entry moving average, progress photos with side-by-side compare.
- **Strength score**: AFS Lift's own bodyweight-relative model (level, maxes, balance).
- **Health Connect**: body weight both ways (@capgo/capacitor-health); finished workouts written as strength-training sessions (`WorkoutHealthPlugin.kt`).
- **Generate a program** with Claude using your own API key (Settings), reviewed before saving.
- **Last 7 days** of food: a line on the Macros tab and the page behind it, each day against its target, fasting included, the rolling average, and lifting days next to rest days. Only full days are averaged (`src/foodweek.js`).
- **Fasting** (on or off): the day's first food opens the eating window; closing the day, or the window running out, starts the fast. Timer, times you can correct, the week ahead with planned food, and an optional question before logging food in a fast (`src/fasting.js`).

## Importing programs

Programs → Import takes an AFS Lift program file (`docs/program-format.md`). Make one from a program PDF with the
`afs-lift-program-json` Claude skill. Converted programs are personal copies: keep them out of this public repo.

## Exercise library

Form photos and steps come from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain, Unlicense),
bundled as `src/data/fedb.json`; photos load from GitHub. New exercises (typed, imported or generated) get category,
type and photos matched by name; each exercise can also hold its own form link.

## Import and export

More → Import and export. **Export everything** makes one file with the whole app. **Choose a file** takes any file and
works out what it is (`src/sources.js`):
- an AFS Lift export puts the whole app back, after showing what it would replace;
- a program or body scan opens for review;
- exports from other apps are added to what's here: FitNotes (backup file or CSV), MacroFactor (food log and custom
  foods) and Cronometer (biometrics).

Importing the same file again skips what's already there. Weights are stored in kg internally. To read a new kind of file,
add a line to `SOURCES` in `src/sources.js` and what opens it to `OPEN` in `src/ui/transfer.js`.

## Layout

```
index.html, src/          The app (Vite-built, vanilla JS)
  store.js                IndexedDB persistence + in-memory copy
  calc.js                 Pure logic: units, PRs, plates, CSV (tested)
  importers.js            FitNotes backup and workout CSV import (sql.js reads backups)
  timer.js, native.js     Rest timer, Capacitor plugin wrappers
scripts/test-core.mjs     Runs before every build (`npm test`)
android/                  Capacitor Android project
```

Develop in a browser with `npm run dev`; everything except notifications, haptics and sharing works there.

## Never change

The signing key (GitHub secrets `ANDROID_KEYSTORE_*`), the `applicationId`, or the
`versionCode = run number` rule. Changing any of them breaks in-place updates.
