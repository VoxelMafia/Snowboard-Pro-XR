import { describe, expect, it, vi } from 'vitest';
import { DiscordLine, activityOf } from '../src/app/Discord';
import { discordPage } from '../tools/discord/plugin.mjs';

describe('the game inside Discord', () => {
  it('knows its number from the address', () => {
    expect(activityOf('1234567890.discordsays.com')).toBe('1234567890');
    expect(activityOf('voxelmafia.github.io')).toBe('');
    expect(activityOf('1.discordsays.com.example.org')).toBe('');
  });

  it('says hello, and takes READY from Discord alone', () => {
    const said: unknown[] = [], line = new DiscordLine({ postMessage: (m) => said.push(m) }, '12', 'frame-1');
    const ready = line.onReady = vi.fn();
    line.hello();
    expect(said).toEqual([[0, { v: 1, encoding: 'json', client_id: '12', frame_id: 'frame-1', sdk_version: '2.5.0' }]]);
    const answer = [1, { cmd: 'DISPATCH', evt: 'READY', data: {}, nonce: null }];
    line.hear('https://discord.com.example.org', answer);
    line.hear('https://discord.com', 'READY');
    line.hear('https://discord.com', [1, null]);
    expect(ready).not.toHaveBeenCalled();
    line.hear('https://ptb.discord.com', answer);
    expect(ready).toHaveBeenCalledOnce();
    line.command('OPEN_EXTERNAL_LINK', { url: 'https://nightride.fm/' });
    expect(said[1]).toEqual([1, { cmd: 'OPEN_EXTERNAL_LINK', args: { url: 'https://nightride.fm/' }, nonce: expect.any(String) }]);
  });

  it('gets a page with no script written into it, in the same order', () => {
    const { 'index.html': page, ...scripts } = discordPage('<!doctype html>\n<html lang="en"><head><link rel="manifest" href="/a/m.json" /><script>window.FILES = "$&";</script></head><body><script>go(FILES);</script></body></html>');
    expect(page).toContain('<html data-place="discord" lang="en">');
    expect(page).not.toContain('manifest');
    const names = [...page!.matchAll(/<script src="\.\/([^"]+)"><\/script>/g)].map((m) => m[1]!);
    expect(names.map((n) => scripts[n])).toEqual(['window.FILES = "$&";', 'go(FILES);']);
    expect(() => discordPage('<html><body onload="go()"></body></html>')).toThrow(/onload/);
  });
});
