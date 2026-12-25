// Player settings, kept in the browser between visits (falls back to defaults where storage is blocked).
import { SHAPES } from './shapes.js';

const KEY = 'nhg-settings';
const DEFAULTS = { sfx: 0.8, music: 0.5, sens: 1, diff: 'normal', rounds: 5, mode: 'mix', shape: 'mix', name: '' };

export const DIFFS = {
  // react/err: how slowly and sloppily bot hunters attack; hunter/runner: bot speed; skill: bot delay before using a skill
  easy: { name: '쉬움', react: 1.7, err: 1.8, hunter: 0.92, runner: 0.93, skill: 2 },
  normal: { name: '보통', react: 1, err: 1, hunter: 1, runner: 1, skill: 1 },
  hard: { name: '어려움', react: 0.6, err: 0.6, hunter: 1.05, runner: 1.03, skill: 0.5 },
};
export const ROUND_CHOICES = [3, 5, 10];

export const settings = { ...DEFAULTS };
if (typeof window !== 'undefined') {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    for (const k of ['sfx', 'music']) if (saved[k] >= 0 && saved[k] <= 1) settings[k] = saved[k];
    if (saved.sens >= 0.1 && saved.sens <= 3) settings.sens = saved.sens;
    if (Object.hasOwn(DIFFS, saved.diff)) settings.diff = saved.diff;
    if (ROUND_CHOICES.includes(saved.rounds)) settings.rounds = saved.rounds;
    if (typeof saved.mode === 'string') settings.mode = saved.mode;
    if (typeof saved.name === 'string') settings.name = saved.name.slice(0, 20);
    if (Object.hasOwn(SHAPES, saved.shape)) settings.shape = saved.shape;
  } catch { /* storage blocked or damaged: defaults */ }
}

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* not kept, still works now */ }
}
