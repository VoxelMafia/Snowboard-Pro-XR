# The world's list

A small service that keeps the best runs on the line of the day. The game works fully without it: while `SERVICE` in
`src/app/World.ts` is empty, the game shows no list and asks nobody.

It is one Cloudflare Worker with a D1 database (SQLite). Nothing in this repository is secret.

## Putting it online

1. In Cloudflare, create a D1 database named `snowboard-day`, with the **jurisdiction EU** (it can't be changed later).
2. Put its id into `wrangler.jsonc` (`database_id`). An id is a name, not a key.
3. In Cloudflare, Workers & Pages > Create > import this repository, branch `master`. Each push then updates it.
   The tables are made by the service itself on its first question.
4. Put the address it gets (`https://snowboard-day.<account>.workers.dev`) into `SERVICE` in `src/app/World.ts`.

The service reads the tracks from the game when it is built. After a change to a track, both have to go online: until
then runs are refused as "another version", and the game says so.

Trying it at home: `npx wrangler dev`, then open the game with `?world=http://localhost:8787` (only works on localhost).

## What it keeps

Per rider and day: a made-up name (a number), the best result, the packed run, and a SHA-256 print of a random key that
the game made up. No typed name, no mail, no account, no IP address, no time of day. Before the player presses
"Join the list" the Today page only reads the list, and nothing about the player is sent. "Leave and delete" removes all of it at once, and a daily job removes what is older than a week.
Cloudflare itself sees the IP address while it answers, as every web host does; it also counts sends per address.
The site's privacy notice has to name the service.

## What it checks (`judge.ts`)

The game runs on the player's computer, so a run can't be proven. Checked are: the run is whole and on today's track as it
is now; its own clock agrees with the time claimed; it is not faster than anyone can ride; its flights and rails could be
worth the points claimed; and it is not somebody else's run sent in again. Someone who can program can still build a run
that passes. The list starts anew each day, and the leader's run can be ridden against, so a strange one is seen.

Removing one by hand (Cloudflare > D1 > snowboard-day > Console):

    SELECT rider, name, rank FROM runs WHERE day = CAST(strftime('%s','now') / 86400 AS INTEGER) ORDER BY rank LIMIT 10;
    DELETE FROM runs WHERE rider = '...';
