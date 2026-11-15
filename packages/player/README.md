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

// Sound: an AudioContext output, a composition's mix in step with the visuals, audio assets over fetch.
const output = createAudioOutput(ctx);
const mix = mixComposition(ir, { assets: await fetchAudioAssets(ir, { baseUrl: '/media/', context: ctx }) }).audio;
audioPlayback(player, output, mix).play(0);
```

Main exports: `Player`, `createPlayer`, `rendererTarget`, the clocks `performanceClock`, `audioContextClock`, `manualClock`, `createAudioOutput` (scheduled buffers, gain groups that fade together), `audioPlayback`, `fetchAudioAssets`, `decodeAudioBytes`, and `PLAYER_ERRORS`. It depends on `@omni/core`, `@omni/audio` and `@omni/render/browser`; `src/` imports no Node modules (Biome enforces it).

Docs: [docs/agents/player.md](../../docs/agents/player.md) and [docs/agents/errors.md](../../docs/agents/errors.md#player-omniplayer).
