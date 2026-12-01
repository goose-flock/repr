// Entries v9 lacks. Pure data, consumed by clean.ts. Ids `step:<key>` back the variant ladders (src/data/catalog/ladders.ts).
export type Pattern =
  | 'push-horizontal' | 'push-vertical' | 'pull-horizontal' | 'pull-vertical' | 'squat' | 'lunge' | 'hinge'
  | 'carry' | 'core' | 'conditioning' | 'olympic' | 'isolation' | 'mobility' | 'other';

export interface Addition {
  id: string;
  name: string;
  measurementType: 'bodyweight_reps' | 'duration_only' | 'weight_and_reps' | 'distance_and_duration';
  equipment: string;
  equipmentType: string;
  muscleTargets: string[];
  secondaryMuscleTargets: string[];
  pattern: Pattern;
  category?: 'strength' | 'cardio' | 'other';
  aliases?: string[];
  unilateral?: boolean;
  instructions: string;
}

const bw = (
  id: string, name: string, pattern: Pattern, m: string[], sec: string[], instructions: string,
  o: Partial<Addition> = {},
): Addition => ({
  id, name, measurementType: 'bodyweight_reps', equipment: 'none', equipmentType: 'none',
  muscleTargets: m, secondaryMuscleTargets: sec, pattern, instructions, ...o,
});
const hold = (id: string, name: string, pattern: Pattern, m: string[], sec: string[], instructions: string, o: Partial<Addition> = {}) =>
  bw(id, name, pattern, m, sec, instructions, { measurementType: 'duration_only', ...o });

export const ADDITIONS: Addition[] = [
  // push / handstand
  bw('step:wall-push-up', 'Wall Push-Up', 'push-horizontal', ['chest', 'front-delts'], ['triceps'], 'Stand an arm\'s length from a wall, hands on it at chest height. Lower the chest to the wall and press back.', { aliases: ['Standing Push-Up'] }),
  bw('step:knee-push-up', 'Knee Push-Up', 'push-horizontal', ['chest', 'front-delts', 'triceps'], ['abs'], 'Push-up with the knees on the floor and a straight line from knees to head.', { aliases: ['Kneeling Push-Up'] }),
  bw('step:pike-push-up', 'Pike Push-Up', 'push-vertical', ['front-delts', 'triceps'], ['side-delts', 'upper-chest', 'traps'], 'Hips high in an inverted V. Bend the elbows to bring the head toward the floor between the hands, then press.', { aliases: ['Pike Pushup'] }),
  bw('step:elevated-pike-push-up', 'Elevated Pike Push-Up', 'push-vertical', ['front-delts', 'triceps'], ['side-delts', 'upper-chest', 'traps'], 'Pike push-up with the feet on a box or bench so the torso is closer to vertical.', { equipment: 'bench', aliases: ['Feet-Elevated Pike Push-Up', 'Box Pike Push-Up'] }),
  bw('step:wall-walk', 'Wall Walk', 'push-vertical', ['front-delts', 'triceps'], ['abs', 'traps', 'side-delts'], 'From a push-up position with the feet on a wall, walk the feet up and the hands in until the chest faces the wall. Walk back down.'),
  hold('step:wall-handstand-hold', 'Wall Handstand Hold', 'push-vertical', ['front-delts', 'traps'], ['triceps', 'abs', 'forearms'], 'Kick up chest-to-wall and hold a straight line, shoulders pushed tall.', { aliases: ['Handstand Hold', 'Chest-to-Wall Handstand'] }),
  bw('step:negative-hspu', 'Negative Handstand Push-Up', 'push-vertical', ['front-delts', 'triceps'], ['side-delts', 'traps', 'abs'], 'From a wall handstand lower slowly over 3 to 5 seconds until the head touches the floor, then reset.', { aliases: ['Eccentric HSPU', 'Negative HSPU'] }),
  hold('handstand-hold-freestanding', 'Freestanding Handstand Hold', 'push-vertical', ['front-delts', 'traps'], ['triceps', 'abs', 'forearms'], 'Hold a balanced handstand away from the wall.', { aliases: ['Free Handstand'] }),
  // pull / rings
  bw('step:negative-pull-up', 'Negative Pull-Up', 'pull-vertical', ['lats', 'biceps'], ['mid-back', 'forearms'], 'Jump or step to the top position and lower over 5 seconds.', { equipment: 'pull-up bar', aliases: ['Eccentric Pull-Up'] }),
  bw('step:chest-to-bar-pull-up', 'Chest-to-Bar Pull-Up', 'pull-vertical', ['lats', 'mid-back'], ['biceps', 'forearms', 'rear-delts'], 'Pull until the chest touches the bar.', { equipment: 'pull-up bar', aliases: ['C2B Pull-Up'] }),
  bw('step:ring-row', 'Ring Row', 'pull-horizontal', ['mid-back', 'lats'], ['biceps', 'rear-delts', 'forearms'], 'Hang from rings with the body straight, pull the chest to the rings. Walk the feet forward to make it harder.', { equipment: 'rings', aliases: ['Inverted Ring Row'] }),
  bw('step:ring-pull-up', 'Ring Pull-Up', 'pull-vertical', ['lats', 'biceps'], ['mid-back', 'forearms', 'rear-delts'], 'Pull-up on rings, turning the palms toward the body at the top.', { equipment: 'rings', aliases: ['Rings Pull-Up'] }),
  bw('step:ring-muscle-up', 'Ring Muscle-Up', 'pull-vertical', ['lats', 'chest', 'triceps'], ['biceps', 'front-delts', 'forearms'], 'Pull the rings to the lower chest, transition over them and press to a ring support.', { equipment: 'rings', aliases: ['Rings Muscle-Up'] }),
  hold('dead-hang', 'Dead Hang', 'pull-vertical', ['forearms', 'lats'], ['biceps', 'traps'], 'Hang from a bar with straight arms, shoulders active.', { equipment: 'pull-up bar', aliases: ['Bar Hang'] }),
  // dips
  bw('step:negative-dip', 'Negative Bar Dip', 'push-vertical', ['chest', 'triceps'], ['front-delts'], 'Start at the top of a parallel-bar dip and lower over 3 to 5 seconds.', { equipment: 'parallel bars', aliases: ['Eccentric Dip'] }),
  hold('step:ring-support-hold', 'Ring Support Hold', 'push-vertical', ['triceps', 'chest', 'front-delts'], ['abs', 'forearms'], 'Arms locked at the sides, rings turned out, body tall.', { equipment: 'rings', aliases: ['Rings Support'] }),
  bw('step:ring-push-up', 'Ring Push-Up', 'push-horizontal', ['chest', 'triceps', 'front-delts'], ['abs'], 'Push-up with the hands on rings, rings stay close to the ribs.', { equipment: 'rings', aliases: ['Rings Push-Up'] }),
  bw('step:negative-ring-dip', 'Negative Ring Dip', 'push-vertical', ['chest', 'triceps'], ['front-delts', 'abs'], 'From a ring support lower slowly to the bottom of a ring dip.', { equipment: 'rings', aliases: ['Eccentric Ring Dip'] }),
  bw('step:weighted-dip', 'Weighted Dip', 'push-vertical', ['chest', 'triceps'], ['front-delts'], 'Parallel-bar dip with a belt or vest; log the added kg.', { equipment: 'parallel bars', aliases: ['Weighted Bar Dip'] }),
  // legs
  bw('step:bulgarian-split-squat', 'Bulgarian Split Squat', 'lunge', ['quads', 'glutes'], ['hamstrings', 'adductors'], 'Rear foot on a bench, squat on the front leg.', { equipment: 'bench', unilateral: true, aliases: ['Rear-Foot-Elevated Split Squat', 'RFESS'] }),
  bw('step:assisted-pistol', 'Assisted Pistol Squat', 'squat', ['quads', 'glutes'], ['hamstrings', 'adductors'], 'Pistol squat holding a post, TRX or rings for support.', { unilateral: true, aliases: ['Supported Pistol Squat'] }),
  bw('step:box-pistol', 'Box Pistol Squat', 'squat', ['quads', 'glutes'], ['hamstrings', 'adductors'], 'Single-leg squat down to a box and back up; lower the box over time.', { equipment: 'bench', unilateral: true, aliases: ['Pistol Squat to Box'] }),
  bw('step:pistol-squat', 'Pistol Squat', 'squat', ['quads', 'glutes'], ['hamstrings', 'adductors', 'abs'], 'Single-leg squat to full depth with the other leg held out in front, bodyweight.', { unilateral: true, aliases: ['Single-Leg Squat', 'One-Leg Squat'] }),
  bw('shrimp-squat', 'Shrimp Squat', 'squat', ['quads', 'glutes'], ['hamstrings', 'adductors'], 'Single-leg squat with the rear foot held behind; touch the back knee to the floor.', { unilateral: true }),
  bw('cossack-squat', 'Cossack Squat', 'squat', ['quads', 'adductors', 'glutes'], ['hamstrings'], 'Wide stance, shift side to side into a deep single-leg squat with the other leg straight.', { unilateral: true, aliases: ['Side Lunge Squat'] }),
  hold('wall-sit', 'Wall Sit', 'squat', ['quads'], ['glutes', 'calves'], 'Back against a wall, thighs parallel to the floor, hold.', { aliases: ['Wall Squat'] }),
  // core
  hold('step:hollow-hold-tucked', 'Tucked Hollow Hold', 'core', ['abs'], ['hip-flexors', 'obliques'], 'On the back, knees tucked, lower back pressed down, shoulders and legs off the floor.', { aliases: ['Tuck Hollow Hold'] }),
  hold('step:hollow-hold', 'Hollow Body Hold', 'core', ['abs'], ['hip-flexors', 'obliques'], 'On the back, legs straight and low, arms overhead, lower back pressed down.', { aliases: ['Hollow Hold', 'Hollow Body'] }),
  bw('step:hollow-rock', 'Hollow Rock', 'core', ['abs'], ['hip-flexors', 'obliques'], 'Hold the hollow position and rock back and forth without losing it.', { aliases: ['Hollow Body Rock'] }),
  bw('hanging-knee-raise', 'Hanging Knee Raise', 'core', ['abs', 'hip-flexors'], ['forearms', 'lats'], 'Hang from a bar and raise the knees to the chest without swinging.', { equipment: 'pull-up bar', aliases: ['Knee Raise'] }),
  bw('step:toes-to-bar', 'Toes to Bar', 'core', ['abs', 'hip-flexors'], ['forearms', 'lats'], 'Hang from a bar and raise the straight legs until the toes touch it.', { equipment: 'pull-up bar', aliases: ['T2B', 'Toes-to-Bar'] }),
  hold('l-sit', 'L-Sit', 'core', ['abs', 'hip-flexors'], ['triceps', 'front-delts', 'quads'], 'Support the body on straight arms with the legs held straight out in front.', { aliases: ['L Sit Hold'] }),
  bw('v-up', 'V-Up', 'core', ['abs'], ['hip-flexors', 'obliques'], 'Lying flat, raise the straight legs and torso together to touch the toes.', { aliases: ['V Sit-Up', 'Jackknife V-Up'] }),
  bw('bicycle-crunch', 'Bicycle Crunch', 'core', ['abs', 'obliques'], ['hip-flexors'], 'Alternate bringing opposite elbow and knee together while the other leg extends.', { aliases: ['Bicycles'] }),
  bw('dragon-flag', 'Dragon Flag', 'core', ['abs'], ['lats', 'hip-flexors', 'lower-back'], 'On a bench, lift the whole body straight from the shoulders and lower under control.'),
  // hinge / carry / conditioning
  { id: 'kettlebell-swing', name: 'Kettlebell Swing', measurementType: 'weight_and_reps', equipment: 'kettlebell', equipmentType: 'kettlebell', muscleTargets: ['glutes', 'hamstrings'], secondaryMuscleTargets: ['lower-back', 'front-delts', 'forearms'], pattern: 'hinge', category: 'strength', aliases: ['Two-Hand Kettlebell Swing', 'KB Swing'], instructions: 'Hinge, hike the bell back, drive the hips forward and let the bell float to chest height.' },
  bw('nordic-hamstring-curl', 'Nordic Hamstring Curl', 'hinge', ['hamstrings'], ['glutes', 'calves'], 'Kneel with the ankles anchored, lower the body forward as slowly as possible and push back up.', { aliases: ['Nordic Curl', 'Nordics'] }),
  { id: 'suitcase-carry', name: 'Suitcase Carry', measurementType: 'distance_and_duration', equipment: 'dumbbell', equipmentType: 'dumbbell', muscleTargets: ['obliques', 'forearms'], secondaryMuscleTargets: ['traps', 'glutes'], pattern: 'carry', category: 'other', unilateral: true, aliases: ['One-Arm Farmer Carry'], instructions: 'Carry a heavy weight in one hand at your side, torso upright, no leaning.' },
  { id: 'overhead-carry', name: 'Overhead Carry', measurementType: 'distance_and_duration', equipment: 'dumbbell', equipmentType: 'dumbbell', muscleTargets: ['front-delts', 'traps'], secondaryMuscleTargets: ['abs', 'obliques', 'forearms'], pattern: 'carry', category: 'other', aliases: ['Waiter Walk'], instructions: 'Walk with the weight locked out overhead, ribs down.' },
  bw('bear-crawl', 'Bear Crawl', 'conditioning', ['front-delts', 'quads'], ['abs', 'triceps'], 'On hands and toes with the knees just off the floor, crawl forward.', { measurementType: 'duration_only', category: 'other' }),
  bw('burpee', 'Burpee', 'conditioning', ['chest', 'quads', 'glutes'], ['triceps', 'front-delts', 'abs'], 'Drop to the floor, push-up, jump the feet in and jump up with the hands overhead.', { category: 'other', aliases: ['Burpees'] }),
  bw('jumping-jacks', 'Jumping Jacks', 'conditioning', ['calves', 'quads'], ['side-delts', 'glutes'], 'Jump the feet wide while the arms go overhead, then back.', { category: 'cardio', aliases: ['Jumping Jack'] }),
  bw('high-knees', 'High Knees', 'conditioning', ['quads', 'hip-flexors'], ['calves', 'abs'], 'Run in place driving the knees to hip height.', { category: 'cardio', measurementType: 'duration_only' }),
  bw('step:jump-rope-alternate-foot', 'Jump Rope, Alternate Foot', 'conditioning', ['calves', 'quads'], ['glutes', 'forearms'], 'Skip rope landing on alternate feet, like a light jog.', { measurementType: 'duration_only', equipment: 'jump rope', category: 'cardio', aliases: ['Skipping Rope Jog Step', 'Boxer Skip'] }),
  bw('step:jump-rope-high-knees', 'Jump Rope, High Knees', 'conditioning', ['quads', 'hip-flexors', 'calves'], ['glutes', 'abs'], 'Rope run with the knees driven up, fast cadence.', { measurementType: 'duration_only', equipment: 'jump rope', category: 'cardio' }),
  bw('step:jump-rope-single-leg', 'Jump Rope, Single Leg', 'conditioning', ['calves', 'quads'], ['glutes', 'abs'], 'Hop on one foot over the rope; switch legs.', { measurementType: 'duration_only', equipment: 'jump rope', category: 'cardio', unilateral: true }),
  bw('step:double-under', 'Double Under', 'conditioning', ['calves', 'quads'], ['forearms', 'glutes', 'abs'], 'One jump, two rope passes. Count the reps.', { equipment: 'jump rope', category: 'cardio', aliases: ['Double Unders', 'DU'] }),
  { id: 'running-outdoor', name: 'Running, Outdoor', measurementType: 'distance_and_duration', equipment: 'none', equipmentType: 'none', muscleTargets: ['quads', 'hamstrings', 'glutes'], secondaryMuscleTargets: ['calves'], pattern: 'conditioning', category: 'cardio', aliases: ['Run', 'Jogging', 'Outdoor Run'], instructions: 'Run outside; log distance and time.' },
  { id: 'running-laps', name: 'Running, Track Laps', measurementType: 'distance_and_duration', equipment: 'none', equipmentType: 'none', muscleTargets: ['quads', 'hamstrings', 'glutes'], secondaryMuscleTargets: ['calves'], pattern: 'conditioning', category: 'cardio', aliases: ['Laps', 'Track Run', 'Lap Run'], instructions: 'Run laps of a known track; log laps as distance (400 m per standard lap) and time.' },
  { id: 'walking-outdoor', name: 'Walking, Outdoor', measurementType: 'distance_and_duration', equipment: 'none', equipmentType: 'none', muscleTargets: ['quads', 'glutes'], secondaryMuscleTargets: ['calves'], pattern: 'conditioning', category: 'cardio', aliases: ['Walk'], instructions: 'Brisk walk; log distance and time.' },
  { id: 'swimming', name: 'Swimming', measurementType: 'distance_and_duration', equipment: 'none', equipmentType: 'none', muscleTargets: ['lats', 'front-delts'], secondaryMuscleTargets: ['triceps', 'abs', 'quads'], pattern: 'conditioning', category: 'cardio', aliases: ['Swim', 'Laps Swim'], instructions: 'Swim laps; log distance and time.' },
];
