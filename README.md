# Passing the Parcel

The party game, passed between phones. Everyone at the table wraps a layer for someone else. The parcel jumps from phone to phone while the music plays, and whoever is holding it when the music stops tears a layer off and reads the note out. The last layer holds the prize.

Play it at https://passing-the-parcel.netlify.app. It works with 2 to 10 people, in one room or spread across a video call. If you're on your own, house guests can fill the empty chairs.

I made it for week 1 of Netlify Unwrapped (holiday games).

## How it uses Netlify Server

The game is one long-running Netlify Server process ([netlify/server/index.ts](netlify/server/index.ts)). Each phone holds a WebSocket open to it, and the tables live in its memory.

The parcel can only be in one place because only the server moves it. A phone asks to pass, the server checks it is actually holding the parcel, and then tells everyone where it went. The server also owns the music. It picks when the music stops, so nobody can time a grab, and it steers the stop the way a good aunt does at a birthday party: everyone gets a turn before anyone gets a second one, and nobody unwraps a note they wrote while someone else's is still inside. The notes and the prize stay on the server until the moment they come out of the paper, so they are never in the page early.

Phones keep the music in step by measuring the server clock over the same socket, so the music stops at the same moment on every phone. The visitor's city comes from `context.geo` on the WebSocket upgrade, which is how the end screen can say the parcel travelled 6,700 km between Delhi and London.

A server instance doesn't live forever: deploys replace it, and so does the 8 hour limit. An `onShutdown` hook saves every table that still has people at it to Netlify Blobs and closes the sockets with code 1012. The phones reconnect straight away, and the new instance loads the table and carries on. An `onHealthCheck` hook reports how many tables and players the instance is holding, so they show up on the project's Server page next to Netlify's own numbers.

## Code

[server/table.ts](server/table.ts) is the game itself: a state machine with the clock, timers and randomness passed in, so [the tests](test/) can play a few hundred games in a few milliseconds. [server/registry.ts](server/registry.ts) maps sockets to seats and handles joining, resuming, rate limits and snapshots. The client is Preact with signals; the table and the parcel are drawn with three.js in [src/scene](src/scene), and the music is synthesized with the Web Audio API in [src/audio](src/audio), with no audio files.

```
npm install
npm test                 # game logic
netlify dev              # Vite on :5173 (open this one) and the server on :8888
node scripts/play-e2e.mjs http://localhost:8888   # plays a whole game over real WebSockets
```

## Credits

The tunes are Jingle Bells (James Lord Pierpont, 1857) and three traditional ones, Deck the Halls, We Wish You a Merry Christmas and Auld Lang Syne. All four are in the public domain; the arrangements are new and synthesized in the browser, and the printed source used for each melody is credited in [src/audio/tunes.ts](src/audio/tunes.ts). The fonts are Fraunces, Atkinson Hyperlegible Next and Kalam, under the SIL Open Font License (copies in [public/fonts](public/fonts)).
