# @omni/parity

The browser parity harness, for development only (private, never shipped). It compares what Omni draws in Node with what browsers draw.

```ts
import { bundle, compareRgba, findChromium, gpuModes, launch, serveStatic } from '@omni/parity';

await bundle({ entries: { page: 'examples/browser/page.ts' }, outDir: 'out/browser/bundle' });   // Vite, browser conditions
const server = await serveStatic([{ prefix: '/', dir: 'out/browser/bundle' }]);                 // 127.0.0.1 only
const [mode] = gpuModes();                                                                      // NVIDIA, default EGL, SwiftShader
const browser = await launch({ binary: findChromium(), profile: `${process.env.KIROCREW_SCRATCH}/p`, flags: mode.flags, env: mode.env });
const page = await browser.open(`${server.origin}/index.html`, 1280, 720);
const value = await page.evaluate('omniHarness.frame(10)');
const bytes = await page.bytes('omniHarness.pixels()');   // copied out in 4 MB chunks
compareRgba(nodeRgba, bytes, 1920, 1080);                  // { ssim, identical, differingPixels, maxDiff, meanAbsDiff }
await browser.close(); await server.close();
```

- `ssim`, `bestAlignedSsim`, `toGray`, `crop`, `inkBounds`, `compareRgba`: SSIM (Wang et al. 2004, 11x11 Gaussian, sigma 1.5) on Rec. 709 luminance, from T3.
- `launch`: one headless Chromium over the DevTools protocol with a private profile (wiped before and after), the debugging port on 127.0.0.1, every host name except 127.0.0.1 unresolvable, Brave's canvas and audio farbling turned off (`NO_FARBLING`), and the sandbox when it works (else `--no-sandbox`, as the pages are local). Run one at a time.
- `Page`: besides `evaluate`, `bytes`, `waitFor` and `screenshot` (of the viewport, scrolled or not), it can `press` a key (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, an arrow, `Home`, `End`, one character), `typeText`, send `mouse` events (`move`, `down`, `up`) and `emulateMedia` (`prefers-color-scheme`, `prefers-reduced-motion`), so a page can be driven the way a person drives it (`apps/studio/scripts/ui-check.ts`).
- `serveStatic`: mounts URL prefixes on directories, refuses paths that escape them, sends cross-origin isolation headers and no caching.
- `findChromium` prefers `/usr/lib/brave-browser/brave` over the `/usr/bin/brave` wrapper, whose desktop flags leave headless Chromium without WebGL; `OMNI_CHROMIUM` overrides.

Users: `examples/browser/parity.ts` (`pnpm -F @omni/examples parity:browser`) and `packages/text/scripts/arabic-parity.ts`. Results: [render.md](../../docs/agents/render.md#browser).
