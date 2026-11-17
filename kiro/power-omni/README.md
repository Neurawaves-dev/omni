# Omni power for Kiro

Gives Kiro the Omni tools (`omni mcp`, ten tools over stdio) and four short skills: `write-a-scene`, `render-and-check`, `narrate-with-cues`, `pick-a-theme`. It activates on the keywords in `plugin.json`.

## Install
1. Put `omni` on your PATH, without root. From the Omni checkout:
   ```sh
   pnpm install
   pnpm omni:link          # writes ~/.local/bin/omni; OMNI_BIN_DIR=/some/dir picks another folder
   omni doctor             # Node, ffmpeg, CanvasKit, fonts
   ```
   If the script says the folder is not on your PATH, add the `export PATH=...` line it prints to your shell profile. `pnpm omni:link -- --remove` deletes the launcher. Without the script, an alias `alias omni='node /path/to/omni/packages/agent/bin/omni.ts'` works in a shell but not for `mcp.json`, which needs a real `omni` executable.
2. In Kiro: Powers panel, Add Custom Power, Import power from a folder, choose this folder (`kiro/power-omni`).
3. Open your Omni project in Kiro and mention a keyword, for example "render the scene".

The server runs in the folder Kiro starts it from; every path a tool takes is relative to that project folder and cannot leave it. Run `omni init` in a new project folder first.

## Paid calls
`omni_voice` needs `confirm: true` on each call. Keys (`NEURAWAVES_API_KEY`) are read from your environment and are never part of this power.
