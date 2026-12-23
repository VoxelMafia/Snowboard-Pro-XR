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
];
