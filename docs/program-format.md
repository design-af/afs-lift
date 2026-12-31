# AFS Lift program file — format "afs-lift-program", version 1

One JSON file describes a whole training program, week by week, the way a program PDF or spreadsheet
lays it out. AFS Lift folds it into one program: the same exercise **slot** in different weeks becomes one
item (so progression and history carry through), and each week's numbers are kept as per-week changes.

Converted programs are personal copies of paid material: keep the JSON files private. Don't commit them to
this (public) repo.

```jsonc
{
  "format": "afs-lift-program",
  "version": 1,
  "program": {
    "name": "Program name",                // required
    "author": "Coach name",                // optional
    "source": "Book/PDF title, edition",   // optional
    "notes": "How the program works: progression, effort scale, what to do after a missed session.",
    "warmup_notes": "General warm-up the program asks for",
    "weeks": 12,                           // total weeks
    "deload_weeks": [6],                   // weeks the program calls deload / semi-deload
    "phases": [{ "name": "Foundation block", "from": 1, "to": 5, "notes": "" }]
  },
  "days": [                                // the training days of one week, in order
    { "key": "upper1", "name": "Upper (strength focus)", "notes": "" }
  ],
  "exercises": [                           // optional: extra info per exercise name
    { "name": "Machine Chest Press", "category": "Chest", "type": "weight_reps", "form_url": "https://youtu.be/…" }
  ],
  "weeks": [
    {
      "week": 1,
      "label": "Intro week",               // optional
      "deload": false,                     // optional
      "days": [
        {
          "day": "upper1",                 // a key from "days"
          "notes": "",
          "items": [ /* ITEM, in the order the program lists them */ ]
        }
      ]
    }
  ]
}
```

## ITEM — one exercise on one day of one week

```jsonc
{
  "slot": "upper1-01",          // REQUIRED. Same slot = same exercise position across weeks. Keep it when the
                                //   program swaps the exercise in a later week so progression carries on.
  "exercise": "Machine Chest Press",
  "form_url": "https://youtu.be/…",           // the PDF's link on the exercise name, if any
  "superset": "A1",             // A1/A2, S1… → exercises with the same letter are done back to back
  "warmup_sets": [2, 3],        // number or [min, max]
  "rest": "2-3 min",            // text as printed, or seconds
  "technique": "Myo-reps",      // last-set intensity technique, if any
  "notes": "1 second pause at the bottom…",
  "substitutions": ["Smith Machine Bench Press", { "name": "DB Bench Press", "form_url": "https://…" }],
  "blocks": [ /* BLOCK, at least one */ ]
}
```

## BLOCK — a group of sets with one prescription

Use several blocks when one exercise has differently prescribed sets on the same day: a top set then back-off
sets, a heavy set then a high-rep set, working sets then a drop set. If the PDF lists the same exercise twice in
a row on one day, that is one ITEM with two blocks.

```jsonc
{
  "key": "top",                 // stable across weeks: "main", "top", "backoff", "drop"…
  "name": "Top set",            // label shown while logging
  "sets": 1,                    // REQUIRED, working sets in this block
  "reps": 5,                    // number, [min, max] for a rep range, or "AMRAP"
  "pct_1rm": [75, 80],          // % of 1RM if given (number or range)
  "rpe": 7.5,                   // one target for every set (number or range like [7, 8], "~7-8" → [7, 8])
  "rir": 2,                     // use instead of rpe when the program uses reps in reserve
  "rpe_by_set": [8, 9],         // per-set targets when they differ (null = none for that set)
  "rir_by_set": [1, 2, null],
  "last_set_rpe": [8, 9],       // "early set RPE / last set RPE" layouts: rpe = early sets, this = last set
  "last_set_rir": 0,
  "relative_pct": 80,           // back-off as % of the first block's weight lifted that day
  "kind": "work",               // "work" (default) or "drop"
  "progression": "double",      // optional override: "double" (rep range), "linear", "none"
  "notes": ""
}
```

## How AFS Lift uses it

| In the file | In the app |
|---|---|
| `pct_1rm` | weight = that % of your estimated 1RM (from logged sets, RPE-aware); the midpoint of a range |
| reps range, no % | rep-range progression from what you did last time in that slot; first time, weight from your max at the target RPE |
| fixed reps + `rpe`/`rir` | last time's weight in that block, a step up when you got every rep; converted when the reps or RPE change; first time, weight from your max for those reps at that RPE |
| `relative_pct` | % of today's heaviest set in the first block |
| `rpe_by_set`, `last_set_rpe` | target RPE shown on each planned set |
| `warmup_sets`, `rest` | that many warm-up sets ramped to the working weight; rest timer length |
| `substitutions` | offered first when you tap Swap exercise |
| `form_url` | the exercise's Form link (also fills exercises the app creates) |
| new exercise names | created with category, type and form photos matched from free-exercise-db |

Validation errors stop the import (missing slot, unknown day key, a block without sets, one slot on two days);
warnings are listed and don't.
