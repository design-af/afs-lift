// What an exercise's one-rep max is scored against, found by its name — no UI here.
// The weights are Strength Level's community "Intermediate" standards (strengthlevel.com, read 2026-12-30),
// [men, women] in lb. The Score page's own lifts sit on the same scale: its multiples are these weights
// over about 170 lb for men and 140 lb for women, so every other lift is turned into a multiple the same way.
// Only what a standard really covers is here: no match means no score, not a guess.
const BASE = { m: 170, f: 140 };
const words = (name) => ` ${String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  .replace(/ (dumbell|dumbel|db) /g, ' dumbbell ').replace(/ bb /g, ' barbell ').replace(/ hammer strength /g, ' machine ').replace(/ iso lateral /g, ' machine ')
  .replace(/ triceps /g, ' tricep ').replace(/ biceps /g, ' bicep ').replace(/ (flyes?|flies|flys) /g, ' fly ').replace(/ pec deck /g, ' machine fly ')
  .replace(/ rdl /g, ' romanian deadlift ').replace(/ (pull|chin|push) ups? /g, ' $1up ').replace(/ (pull|chin|push)ups /g, ' $1up ').replace(/ pull down /g, ' pulldown ').replace(/ push down /g, ' pushdown ')
  .replace(/ skull ?crushers? /g, ' skullcrusher ').replace(/ ez bar /g, ' ezbar ').replace(/ t bar /g, ' tbar ').replace(/ (dip|crunch|raise|lunge|row|curl|extension|shrug)e?s /g, ' $1 ');

// [name, men, women, words it must have, words it can't have, how it's logged]
//   how: 'db' = the standard is for one dumbbell, even when you lift two; 'bw' = your body weight counts too (a multiple, not lb)
const T = [
  // legs
  ['Leg press calf raise', 434, 296, /(?=.* leg press )(?=.* calf )/],
  ['Seated calf raise', 200, 146, /(?=.* seated )(?=.* calf )/, /dumbbell/],
  ['Machine calf raise', 302, 195, /(?=.* calf )(?=.* (standing|machine) )/, /dumbbell|barbell|smith|donkey/],
  ['Horizontal leg press', 370, 248, /(?=.* leg press )(?=.* (horizontal|seated) )/],
  ['Sled leg press', 500, 333, / leg press /, /vertical/],
  ['Leg extension', 219, 135, / leg extension /],
  ['Seated leg curl', 176, 108, /(?=.* seated )(?=.* leg curl )/],
  ['Lying leg curl', 140, 83, /(?=.* (lying|prone) )(?=.* leg curl )/],
  ['Hip adduction', 218, 147, / (adduction|adductor) /],
  ['Hip abduction', 203, 157, / (abduction|abductor) /],
  ['Hack squat', 335, 203, / hack squat /, /barbell/],
  ['Belt squat', 430, 261, / belt squat /],
  ['Front squat', 231, 138, / front squat /, /dumbbell|kettlebell|smith/],
  ['Goblet squat', 88, 58, / goblet squat /],
  ['Smith machine squat', 246, 136, /(?=.* smith )(?=.* squat )/, /split|front/],
  ['Dumbbell Bulgarian split squat', 69, 45, /(?=.* dumbbell )(?=.* bulgarian )/, null, 'db'],
  ['Dumbbell lunge', 63, 41, /(?=.* dumbbell )(?=.* lunge )/, null, 'db'],
  ['Squat', 297.5, 175, /^ (barbell |back |high bar |low bar )*squat $/],
  ['Hip thrust', 309, 225, / hip thrust /, /machine|smith|dumbbell/],
  ['Barbell glute bridge', 282, 205, /(?=.* barbell )(?=.* glute bridge )/],
  // hinge
  ['Dumbbell Romanian deadlift', 92, 61, /(?=.* dumbbell )(?=.* romanian deadlift )/, null, 'db'],
  ['Romanian deadlift', 270, 151, / romanian deadlift /, /smith|kettlebell/],
  ['Stiff-legged deadlift', 284, 154, /(?=.* stiff )(?=.* deadlift )/, /dumbbell|smith|kettlebell/],
  ['Sumo deadlift', 370, 209, / sumo deadlift /, /dumbbell|smith|kettlebell/],
  ['Deadlift', 340, 203, /^ (barbell |conventional )*deadlift $/],
  ['Good morning', 190, 102, / good morning /],
  ['Machine back extension', 232, 156, /(?=.* back extension )(?=.* machine )/],
  // back
  ['Upright row', 130, 68, / upright row /, /dumbbell|cable|smith|kettlebell/],
  ['Dumbbell row', 91, 48, /(?=.* dumbbell )(?=.* row )/, null, 'db'],
  ['T-bar row', 192, 98, / tbar row /],
  ['Barbell row', 172.125, 99.75, / (barbell row|pendlay row|bent over row) /, /smith/],
  ['Seated cable row', 186, 105, /(?=.* (cable|seated) )(?=.* row )/, /machine|high|smith/],
  ['Machine row', 221, 118, /(?=.* machine )(?=.* row )/, /smith/],
  ['Lat pulldown', 180, 105, / pulldown /, /straight|stiff/],
  ['Dumbbell pullover', 76, 41, /(?=.* dumbbell )(?=.* pullover )/],
  ['Barbell shrug', 279, 149, / barbell shrug /],
  ['Dumbbell shrug', 93, 55, / dumbbell shrug /, null, 'db'],
  ['Pull-up', 1.35, 0.95, / (pullup|chinup) /, null, 'bw'],
  // chest
  ['Close-grip bench press', 206, 111, /(?=.* close grip )(?=.* bench )/, /dumbbell|smith|machine/],
  ['Incline dumbbell bench press', 83, 44, /(?=.* dumbbell )(?=.* incline )(?=.* press )/, null, 'db'],
  ['Dumbbell bench press', 85, 44, /(?=.* dumbbell )(?=.* bench press )/, /decline/, 'db'],
  ['Smith machine bench press', 199, 102, /(?=.* smith )(?=.* bench press )/, /incline|decline/],
  ['Machine chest press', 189, 83, /(?=.* (machine|chest press) )(?=.* (bench|chest|horizontal|vertical|incline|decline) )(?=.* press )/, /smith|dumbbell|cable/],
  ['Incline bench press', 190, 95, /(?=.* incline )(?=.* bench press )/, /smith/],
  ['Decline bench press', 232, 120, /(?=.* decline )(?=.* bench press )/, /smith|dumbbell/],
  ['Bench press', 212.5, 112, / bench press /, /smith|dumbbell|floor/],
  ['Machine reverse fly', 141, 67, /(?=.* machine )(?=.* (rear|reverse) )(?=.* fly )/],
  ['Dumbbell reverse fly', 37, 22, /(?=.* dumbbell )(?=.* (rear|reverse) )(?=.* (fly|raise) )/, null, 'db'],
  ['Machine chest fly', 188, 88, / machine fly |(?=.* machine )(?=.* fly )/],
  ['Dumbbell fly', 50, 26, /(?=.* dumbbell )(?=.* fly )/, null, 'db'],
  ['Seated dip machine', 240, 132, / seated dip | dip machine /],
  ['Dip', 1.65, 1.27, / dip /, /bench|machine/, 'bw'],
  // shoulders
  ['Machine shoulder press', 162, 69, /(?=.* machine )(?=.* (shoulder|overhead) press )/, /smith/],
  ['Dumbbell shoulder press', 67, 33, /(?=.* dumbbell )(?=.* (shoulder|overhead) press )/, null, 'db'],
  ['Push press', 180, 101, / push press /, /dumbbell|kettlebell/],
  ['Overhead press', 136, 70, / (overhead|military|shoulder) press /, /smith|kettlebell|behind|cable|landmine/],
  ['Machine lateral raise', 129, 62, /(?=.* machine )(?=.* lateral )(?=.* raise )/],
  ['Cable lateral raise', 34, 24, /(?=.* cable )(?=.* lateral )(?=.* raise )/],
  ['Dumbbell lateral raise', 35, 20, /(?=.* lateral )(?=.* raise )/, /leaning|plate/, 'db'],
  ['Dumbbell front raise', 37, 21, /(?=.* dumbbell )(?=.* front )(?=.* raise )/, null, 'db'],
  ['Face pull', 100, 73, / face pull /],
  // arms
  ['Dumbbell wrist curl', 56, 34, /(?=.* dumbbell )(?=.* wrist curl )/, /reverse/, 'db'],
  ['Machine biceps curl', 122, 60, /(?=.* machine )(?=.* curl )/, /leg|wrist|hamstring/],
  ['Preacher curl', 96, 55, / preacher curl /, /dumbbell|hammer|cable/],
  ['Hammer curl', 50, 27, / hammer curl /, /preacher|cable|rope/, 'db'],
  ['Concentration curl', 46, 28, / concentration curl /, /cable/, 'db'],
  ['Dumbbell curl', 46, 27, / dumbbell curl /, null, 'db'],
  ['Cable curl', 108, 56, / cable curl /],
  ['EZ bar curl', 100, 59, / ezbar curl /],
  ['Barbell curl', 99, 54, / barbell curl /],
  ['Dumbbell kickback', 38, 23, /(?=.* dumbbell )(?=.* kickback )/, /glute/, 'db'],
  ['Machine triceps extension', 158, 91, /(?=.* tricep )(?=.* (extension|pushdown) )(?=.* machine )/],
  ['Triceps pushdown', 119, 66, / pushdown /],
  ['Cable overhead triceps extension', 90, 48, /(?=.* cable )(?=.* overhead )(?=.* tricep )/],
  ['Lying triceps extension', 92, 46, / skullcrusher |(?=.* lying )(?=.* tricep extension )/, /dumbbell|cable|machine/],
  // middle
  ['Machine crunch', 163, 96, /(?=.* machine )(?=.* crunch )/],
  ['Cable crunch', 144, 106, / cable crunch /],
];
// one side at a time has its own standards, and only these two were found
const ONE_SIDE = [
  ['One-arm lat pulldown', 121, 70, / pulldown /],
  ['Single-leg press', 272, 163, / leg press /, /calf/],
];

export function standardFor(name) {
  const n = words(name);
  if (/ (assisted|band|banded|partial|pause|paused|deficit|landmine|reverse grip) /.test(n)) return null;
  const list = / (single|unilateral|one arm|one leg|1 arm|1 leg|sa) /.test(n) && !/ (concentration|kickback|dumbbell row) /.test(n) ? ONE_SIDE : T;
  const hit = list.find(([, , , has, not]) => has.test(n) && !(not && not.test(n)));
  if (!hit) return null;
  const [label, m, f, , , how = ''] = hit;
  return { label, how, ...(list === ONE_SIDE ? { one: true } : {}), ref: how === 'bw' ? { m, f } : { m: m / BASE.m, f: f / BASE.f } };
}
