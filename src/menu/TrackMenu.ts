/** One track on the menu's Tracks page. */
export interface TrackCard {
  readonly id: string;
  readonly name: string;
  /** The one thing this track is remembered for, a few words. */
  readonly highlight: string;
  /** The part of the campaign it belongs to. */
  readonly chapter: string;
  /** 0 = ridden or not, no medal yet; 1 bronze, 2 silver, 3 gold. */
  readonly medal?: 0 | 1 | 2 | 3;
  /** Your best on it, as shown, e.g. "12,400". */
  readonly best?: string;
  /** Why it can't be ridden yet, e.g. "Win 2 more medals in Races"; empty or missing = open. */
  readonly locked?: string;
}

/** The line of the day: one track that everybody in the world rides for 24 hours. */
export interface Today {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly highlight: string;
  /** Until the next one: "5 h 12 min". */
  readonly left: string;
  /** One's own best on it today, as shown ('' before the first finished run), and how many runs were finished. */
  readonly best: string;
  readonly runs: number;
}
export interface TodaySource {
  today(): Today;
  /** The game's address with today's line in it, whatever day it is opened on. */
  address(url: string): string;
}

/** The world's list of the line of the day, where there is a service for it. */
export interface WorldRow { readonly place: number; readonly name: string; readonly text: string; readonly me: boolean }
export interface WorldSource {
  /** Called when there is something new to show. */
  onChange: (() => void) | null;
  /** The player takes part: before that nothing of theirs is sent. */
  readonly joined: boolean;
  /** The made-up name they stand there with, or would. */
  readonly myName: string;
  readonly riders: number;
  /** The best ten, and the player if they stand further down. */
  rows(): readonly WorldRow[];
  /** What went wrong, or was done ('' nothing). */
  readonly note: string;
  /** Ask for the newest list (as often as one likes: it is asked for only now and then). */
  look(): Promise<void>;
  join(): Promise<void>;
  /** Another name, before joining. */
  other(): void;
  /** Off the list, everything deleted. */
  leave(): Promise<void>;
}

/** `text` is shown instead of the points: a race is scored by its time. */
export interface HighScore { readonly name: string; readonly points: number; readonly me?: boolean; readonly text?: string }

/**
 * What the campaign hands the menu (GameMenu.setTracks). The menu only shows and picks: alone a pick
 * also starts the ride, in a room it sets the track for everybody and the lobby stays up.
 */
export interface TrackSource {
  /** Every track in riding order. Read whenever the page is drawn. */
  list(): readonly TrackCard[];
  /** The track picked, or null for the free ride down the endless mountain. */
  readonly current: string | null;
  /** False for a guest in a room: the host picks. */
  readonly canPick: boolean;
  pick(id: string | null): void;
  /** An invite's address with the track picked added to it (?track=...), or as it is for the free ride. */
  address(url: string): string;
  /** The track that starts by itself when a friend arrives, null when none does (free ride): the lobby says so and lets the host change it. */
  readonly next: string | null;
  /** The track to offer the host who has picked none. */
  readonly suggested: string | null;
  /** The best runs ever on a track, best first; the menu shows ten. With it the Scores page has a list for every track. */
  top?(id: string): readonly HighScore[];
  /** The player's level and points over all visits, shown beside the game's name. */
  readonly rider?: { readonly level: number; readonly points: number };
}
