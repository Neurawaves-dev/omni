# @omni/player

Plays compositions in browsers for live mode and the studio: play, pause, seek, scrub, loop and playback rate. It draws at `requestAnimationFrame`, and composition time always comes from a clock (the page's, or an AudioContext's), never from counting frames.

```ts
import { audioContextClock, createPlayer, Player, rendererTarget } from '@omni/player';

const { player, dispose } = await createPlayer(ir, canvas, { loop: true });   // WebGL2 renderer on the canvas
player.play();
player.scrub(3.2); player.endScrub();
player.setRate(1.5); player.setLoop({ start: 2, end: 6 });
player.on('draw', ({ t, frame }) => {});

// Live mode: visuals follow the audio being heard.
player.setClock(audioContextClock(ctx));
player.play({ from: 0, at: voiceStartTime });

// Any target: { duration, fps, frameCount, drawFrame(frame), drawTime?(t) }.
new Player(rendererTarget(renderer), { snap: 'none' });
```

Main exports: `Player`, `createPlayer`, `rendererTarget`, the clocks `performanceClock`, `audioContextClock`, `manualClock`, and `PLAYER_ERRORS`. It depends on `@omni/core` and `@omni/render/browser`; `src/` imports no Node modules (Biome enforces it).

Docs: [docs/agents/player.md](../../docs/agents/player.md) and [docs/agents/errors.md](../../docs/agents/errors.md#player-omniplayer).
