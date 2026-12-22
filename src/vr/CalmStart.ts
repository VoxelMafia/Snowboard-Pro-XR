/**
 * Where the calm ride starts: the smoothest stretch of the mountain with nothing to hit near it, found by
 * tests/calm-scan.test.ts. (There is no nursery slope on this mountain: it is about 23 degrees like the rest,
 * and the easy speed and the averaged camera make it gentle.) tests/calm.test.ts rides it for a minute, so a
 * change to the mountain that spoils it is noticed: run the search again then.
 */
export const CALM_START = { s: 2340, l: -104 };
