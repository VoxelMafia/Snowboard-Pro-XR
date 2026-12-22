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
