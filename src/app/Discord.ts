/**
 * The game inside Discord: started from a voice channel as an Activity (docs/discord.md). It is the live game, opened by a page
 * of its own (discord/index.html, written by tools/discord/plugin.mjs) in a frame of Discord's, where every file has to come
 * through Discord's own address and players cannot be connected directly.
 */
export const IN_DISCORD = typeof document !== 'undefined' && document.documentElement.dataset.place === 'discord';

/** The Activity's number is the first part of the address Discord gives it: it need not be written down anywhere. */
export const activityOf = (host: string): string => /^(\d+)\.discordsays\.com$/.exec(host)?.[1] ?? '';

/** Kinds of message between the frame and Discord, as in its own kit (github.com/discord/embedded-app-sdk, src/Discord.ts). */
const HANDSHAKE = 0, FRAME = 1;
/** The version of that kit whose way of talking this is. */
const KIT = '2.5.0';
const DISCORD = /^https:\/\/((ptb|canary)\.)?discord(app)?\.com$/;

/**
 * The few words the game has with Discord. Its kit can do far more and brings five libraries along for it; this is what the kit
 * itself sends: a hello with the frame's name, answered by READY, then commands.
 */
export class DiscordLine {
  onReady: (() => void) | null = null;

  constructor(private readonly to: { postMessage(m: unknown, origin: string): void }, private readonly activity: string, private readonly frame: string) {}

  hello(): void { this.say(HANDSHAKE, { v: 1, encoding: 'json', client_id: this.activity, frame_id: this.frame, sdk_version: KIT }); }
  command(cmd: string, args?: object): void { this.say(FRAME, { cmd, args, nonce: crypto.randomUUID() }); }

  hear(origin: string, data: unknown): void {
    if (!DISCORD.test(origin) || !Array.isArray(data) || data[0] !== FRAME) return;
    const said = data[1] as { cmd?: unknown; evt?: unknown } | null;
    if (said?.cmd === 'DISPATCH' && said.evt === 'READY') this.onReady?.();
  }

  // (to whoever holds the frame: after a reload within it the page can't tell any more who that is, and nothing here is a secret)
  private say(kind: number, what: object): void { this.to.postMessage([kind, what], '*'); }
}

/** A frame may not be allowed to read pads, and then asking for them throws: every picture, wherever the game asks. */
function padsOrNone(): void {
  try { navigator.getGamepads?.(); } catch { Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] }); }
}

/** Tell Discord the game is there, and send links out through Discord: the frame may not open a window. */
function meet(frame: string): void {
  // (popped out into a window of its own, Discord is the one that opened it)
  const line = new DiscordLine((parent.opener as Window | null) ?? parent, activityOf(location.hostname), frame);
  addEventListener('message', (e) => line.hear(e.origin, e.data));
  line.onReady = () => {
    line.onReady = null;
    document.addEventListener('click', (e) => {
      const to = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[target=_blank]') : null;
      if (!to) return;
      e.preventDefault();
      line.command('OPEN_EXTERNAL_LINK', { url: to.href });
    });
    // Discord with its graphics acceleration switched off draws a few pictures a second: it asks the player to switch it on.
    line.command('ENCOURAGE_HW_ACCELERATION');
  };
  line.hello();
}

if (IN_DISCORD) {
  padsOrNone();
  // (without Discord around it, opened by hand: the game plays all the same)
  const frame = new URLSearchParams(location.search).get('frame_id');
  if (frame) meet(frame);
}
