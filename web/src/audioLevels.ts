type LevelListener = (out: number, inp: number) => void;

let currentOut = 0;
let currentIn = 0;
const listeners = new Set<LevelListener>();

/**
 * Zero-rerender 30fps audio meter store.
 * Canvas visualizers read `get()` inside rAF; meter bars subscribe and mutate DOM refs directly.
 */
export const audioLevels = {
  get() {
    return { out: currentOut, in: currentIn };
  },
  set(out: number, inp: number) {
    if (out === currentOut && inp === currentIn) return;
    currentOut = out;
    currentIn = inp;
    listeners.forEach((fn) => fn(out, inp));
  },
  subscribe(fn: LevelListener) {
    listeners.add(fn);
    fn(currentOut, currentIn);
    return () => {
      listeners.delete(fn);
    };
  },
};
