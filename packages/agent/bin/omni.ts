#!/usr/bin/env node
// The omni CLI. Node 22.18+ runs this TypeScript directly (built-in type stripping).
import { main } from '../src/cli.ts';

process.exitCode = await main(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
  isTTY: process.stderr.isTTY === true,
});
