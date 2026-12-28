# The game inside Discord

Discord calls it an Activity: started from a voice channel, it runs in a frame inside Discord while everybody talks. It is
the live game itself. Whatever goes live on the web is in Discord with the next start.

## How it works

- Discord loads everything through its own address, `https://<number of the app>.discordsays.com`, and passes it on by the
  mappings below. Nothing else gets through: no radio station, no PeerJS, no line straight from player to player (WebRTC).
- It forbids scripts written into a page, and `index.html` has three. So `vite build` writes `dist/discord/index.html` as well:
  the same page, its scripts in files beside it (`tools/discord/plugin.mjs`). All other files are the web's own.
- That page is marked, and the game sees it as `IN_DISCORD` (`src/app/Discord.ts`): it greets Discord, sends links out through
  Discord, keeps nothing on the device, and leaves out the radio and the friends' rooms.
- No secret is needed for this, and none belongs in this repository. (One is needed only to learn who a player is.)

## Setting it up (once, in the Discord account that owns the app)

1. https://discord.com/developers/applications: New Application.
2. Installation: User Install and Guild Install both on.
3. Activities, URL Mappings, in this order (Discord wants the longer prefix first):

   | Prefix | Target |
   | --- | --- |
   | `/Snowboard-Pro-XR` | `voxelmafia.github.io/Snowboard-Pro-XR` |
   | `/` | `voxelmafia.github.io/Snowboard-Pro-XR/discord` |

4. Activities, Settings: Enable Activities. Under the supported platforms only the computer for now.
5. In Discord: User Settings, Advanced, Developer Mode on. Join a voice channel, open the Activities there, start the game.

Before Discord has checked the app, only its owner, the owner's team and invited testers can start it, on servers with fewer than
25 members.

## Checking it

    npx vite build && node tools/discord/check.mjs dist --shots=/tmp/shots

plays Discord around the build, with the rules Discord sent on 2026-12-28 and a frame that allows as little as possible.
What only the real one can show: how smoothly it runs in there, the pad, and whether the mouse can be captured.

## Riding together, later

Rooms need a small server between the players, as WebSockets are the only live line Discord lets through. For the game that is
one more `Network` (`src/net/Network.ts`) beside `PeerNetwork`; `Room` stays as it is. Everybody in one voice channel's
Activity gets the same `instance_id` in the page's address, so they can meet in one room without a code.
