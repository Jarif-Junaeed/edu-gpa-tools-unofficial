// Static settings for EDU GPA Tools (Unofficial). No logic and no network access here.
// The grading scale below is what the tool uses for its calculations. It may not match
// every rule of the university; always check your official transcript.
window.GPA_CONFIG = Object.freeze({
  // Grade -> grade points
  scale: Object.freeze({
    "A": 4.0,
    "A-": 3.7,
    "B+": 3.3,
    "B": 3.0,
    "B-": 2.7,
    "C+": 2.3,
    "C": 2.0,
    "C-": 1.7,
    "D+": 1.3,
    "D": 1.0,
    "F": 0.0
  }),

  // Mark ranges (documentation only; not shown by the extension).
  ranges: Object.freeze({
    "A": "93+", "A-": "89-<93", "B+": "86-<89", "B": "82-<86", "B-": "79-<82",
    "C+": "75-<79", "C": "72-<75", "C-": "69-<72", "D+": "65-<69", "D": "60-<65", "F": "<60"
  }),

  // Any grade NOT in `scale` (IP, W, I, P, ...) is ignored in GPA.

  // When the same course code appears more than once (retake):
  //   "latest"  - only the most recent attempt counts
  //   "best"    - only the best attempt counts
  //   "average" - every attempt counts
  retakePolicy: "latest",

  // Course codes (regexes) that are NOT counted by default. Courses can also be
  // unticked live in the What-If tab.
  excludeByDefault: Object.freeze([]),

  // Max grade point (used for the chart axis and the target planner)
  maxPoints: 4.0
});
