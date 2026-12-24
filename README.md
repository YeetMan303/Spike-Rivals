# Spikeline Volleyball

An original 3D volleyball game for phones, played in the browser.

- Indoor 6v6 on a regulation court, plus 2v2 beach. Bots fill every empty spot.
- Play vs bots as a full team or locked to one position, with plays, set picking and blocking.
- Team builder with custom teams and jerseys.
- Four original songs and sound effects, and you can add your own songs in Settings.
- Online play: one phone taps **Host a game** and shares the 4-letter code; friends tap **Join** and type it.

It is a static site with no build step: host this folder anywhere (GitHub Pages from the `main` branch root works as is) and open `index.html`.
On a normal website, phones connect through a free public MQTT relay over a secure WebSocket (see `js/net/relayroom.js`); `tests/nettest.html` checks it.
Inside claude.ai it uses the page's room instead.

Tests (Node 20+): `node tests/teams.test.mjs`, `node tests/netsync.test.mjs 0.1 S`, `node tools/botmatch.mjs 2 1`.

Play it: https://yeetman303.github.io/Spike-Rivals/

Font: Baloo 2 (SIL Open Font License, `fonts/OFL-Baloo2.txt`). Art direction: see the "Sunset Arcade" notes in the game code.
