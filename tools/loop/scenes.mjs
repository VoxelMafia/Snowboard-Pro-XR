/** The places the loop looks at every round. Same seed, same spot, same hour, so two builds can be laid side by side. */
export const SCENES = [
  { name: 'summit', query: 'view=third', wait: 9 },
  { name: 'summit-first', query: 'view=first', wait: 9 },
  { name: 'powder', query: 'view=third&autopilot&start=2200&lat=14', wait: 9 },
  { name: 'powder-first', query: 'view=first&autopilot&start=2200&lat=14', wait: 9 },
  { name: 'steep', query: 'view=third&autopilot&start=5000&lat=40', wait: 10 },
  { name: 'forest', query: 'view=third&autopilot&start=9000&lat=0&time=0.3', wait: 10 },
  { name: 'gorge', query: 'view=third&start=4530&lat=-44', wait: 9 },
  { name: 'day', query: 'view=third&autopilot&start=1300&lat=-80&time=0.3', wait: 9 },
  { name: 'dusk', query: 'view=third&autopilot&start=1300&lat=-80&time=0.55', wait: 9 },
  { name: 'night', query: 'view=third&autopilot&start=2200&lat=14&time=0.7', wait: 9 },
  { name: 'quest', query: 'view=third&quality=quest&autopilot&start=2200&lat=14', wait: 9 },
  { name: 'track', query: 'view=third&autopilot&start=1300&lat=-80&time=0.3', wait: 7 },
  { name: 'far', query: 'view=third&autopilot&start=9000&lat=0', wait: 11 },
];

/** The giant mountain (?mountain=1), with `--giant`: each face stands in the light of the same evening, 40 km of l apart; then from the air (metres from the rider: x, up, z). */
export const GIANT = [
  ...[0, 1, 2, 3].map((face) => ({ name: `face-${face}`, query: `mountain=1&view=third&autopilot&start=2200&lat=${face * 40000 - 186}`, wait: 9 })),
  ...[['north', 0, -1], ['east', 1, 0], ['south', 0, 1], ['west', -1, 0]].map(([side, x, z]) => ({ name: `air-${side}`, query: 'mountain=1&view=third', wait: 9, air: [x * 1500, 500, z * 1500] })),
  // The glacier (face 1): its canyons, icefalls and widest crevasse.
  { name: 'ice-canyon', query: 'mountain=1&view=third&autopilot&start=2700&lat=39000', wait: 4 },
  { name: 'ice-canyon-two', query: 'mountain=1&view=third&autopilot&start=5190&lat=38668', wait: 5 },
  { name: 'ice-icefall', query: 'mountain=1&view=third&autopilot&start=6050&lat=41250', wait: 5 },
  { name: 'ice-towers', query: 'mountain=1&view=third&autopilot&start=5480&lat=38872', wait: 5 },
  { name: 'ice-crevasse', query: 'mountain=1&view=third&autopilot&start=4250&lat=40564', wait: 4 },
  { name: 'ice-walls', query: 'mountain=1&view=third&autopilot&start=840&lat=39465', wait: 4 },
  { name: 'ice-first', query: 'mountain=1&view=first&autopilot&start=2700&lat=39000', wait: 4 },
  { name: 'ice-quest', query: 'mountain=1&view=third&quality=quest&autopilot&start=6050&lat=41250', wait: 5 },
];
