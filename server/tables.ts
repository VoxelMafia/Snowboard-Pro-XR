import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackPrint } from '../src/campaign/Dare';
import { LINES } from '../src/campaign/DayPlan';
import { timed } from '../src/campaign/ScoreBook';
import { trackCode } from '../src/campaign/TrackParty';
import { trackIndex, trackNo } from '../src/campaign/Tracks';
import type { TrackFacts } from './judge';

/** What the service has to know of the tracks, read from the game as it is now. */
export function facts(): TrackFacts[] {
  // (the tracks are the same on every mountain, whatever its seed)
  const { spline, features } = campaignWorld(1, true), ground = { y: (s: number) => spline.y(s), over: features.over.bind(features) };
  return LINES.map((id) => {
    const t = trackNo(trackIndex(id))!, d = t.def;
    return { id, code: trackCode(id), print: trackPrint(t, ground), start: t.start, finish: t.finish, centre: t.centre, timed: timed(d), gold: timed(d) ? d.times![2] * 1000 : d.points![2] };
  });
}
