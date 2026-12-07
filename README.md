# Passing the Parcel

Wrap a note. Pass the parcel while the music plays. When it stops, tear off a layer.

It's the party game, on everyone's phone. 2 to 10 players, in one room or on a video call, or on your own with bots. Play it at https://passing-the-parcel.netlify.app.

I made it for week 1 of Netlify Unwrapped.

## How it's built

One [Netlify Server](netlify/server/index.ts) process keeps every table in memory and holds a WebSocket open to each phone. Only the server moves the parcel and stops the music, so nobody can read a note early or time a grab. When Netlify replaces the server, it saves its tables to Netlify Blobs first, and the phones reconnect to the new one without losing the game.

The game rules live in [server/table.ts](server/table.ts), with [tests](test/). The table is drawn with three.js and the music is synthesized in the browser.

```
npm install
npm test
netlify dev    # then open http://localhost:5173
```

## Credits

Jingle Bells, Deck the Halls and Auld Lang Syne are in the public domain. The arrangements are new, and the sources for the melodies are in [src/audio/tunes.ts](src/audio/tunes.ts). Fonts: Fraunces, Atkinson Hyperlegible Next and Kalam, under the SIL Open Font License.
