/**
 * Finding a Chromium binary and choosing GPU flags for headless runs.
 *
 * On this machine /usr/bin/brave is a wrapper script that appends the
 * user's desktop flags from ~/.config/brave-flags.conf (an X11 ozone platform
 * and ANGLE on Vulkan), which leave headless Chromium without WebGL. The
 * harness therefore prefers the binary behind it, /usr/lib/brave-browser/brave,
 * which is the same browser without those flags.
 */
import { existsSync, readFileSync } from 'node:fs';
import { GPU_FLAGS, NO_GPU_FLAGS, SWIFTSHADER_FLAGS } from './cdp.ts';

const CANDIDATES = [
  '/usr/lib/brave-browser/brave',
  '/opt/brave.com/brave/brave',
  '/usr/bin/brave',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
];

/** True when the file is a shell script (a wrapper), not a binary. */
export function isWrapperScript(path: string): boolean {
  try {
    return readFileSync(path).subarray(0, 2).toString() === '#!';
  } catch {
    return false;
  }
}

/** The browser to run: `explicit`, else OMNI_CHROMIUM, else the first candidate that exists. */
export function findChromium(explicit?: string): string {
  const chosen = explicit ?? process.env.OMNI_CHROMIUM ?? CANDIDATES.find((c) => existsSync(c));
  if (chosen === undefined || !existsSync(chosen)) {
    throw new Error(
      `No Chromium found (tried ${explicit ?? process.env.OMNI_CHROMIUM ?? CANDIDATES.join(', ')}). Set OMNI_CHROMIUM or pass --browser.`,
    );
  }
  return chosen;
}

/** A way to give headless Chromium WebGL2. */
export type GpuMode = {
  id: string;
  what: string;
  flags: readonly string[];
  /** Extra environment for the browser process (for example to pick the NVIDIA EGL driver). */
  env?: Record<string, string>;
};

/** GPU setups to try, in order. NVIDIA through EGL needs glvnd's vendor file. */
export function gpuModes(): GpuMode[] {
  const modes: GpuMode[] = [];
  const nvidia = '/usr/share/glvnd/egl_vendor.d/10_nvidia.json';
  if (existsSync(nvidia)) {
    modes.push({
      id: 'gpu-nvidia',
      what: 'WebGL2 on the NVIDIA GPU (ANGLE on OpenGL ES through EGL)',
      flags: GPU_FLAGS,
      env: { __EGL_VENDOR_LIBRARY_FILENAMES: nvidia },
    });
  }
  modes.push({ id: 'gpu-default', what: 'WebGL2 on the default EGL GPU (ANGLE on OpenGL ES)', flags: GPU_FLAGS });
  modes.push({ id: 'swiftshader', what: 'WebGL2 on SwiftShader (the CPU GPU emulator)', flags: SWIFTSHADER_FLAGS });
  return modes;
}

export { GPU_FLAGS, NO_GPU_FLAGS, SWIFTSHADER_FLAGS };
