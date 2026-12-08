// What kind of screen the app is on, for wording that differs between a computer and a phone.

/** A mouse or trackpad is the main pointer (a computer), not a touch screen. */
export const finePointer = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

/** "Click" on a computer, "Tap" on a phone. */
export const TAP = finePointer ? 'Click' : 'Tap';
export const tap = TAP.toLowerCase();
