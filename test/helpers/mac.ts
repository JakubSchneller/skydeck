/**
 * The one place the suite names the platform: the skips of cases that cannot run on a Mac, of cases
 * that need one, and the facts the helpers read from /proc elsewhere.
 */
import { spawnSync } from 'node:child_process';

import { procStartFromLstart } from '../../src/claude/procstat.ts';

/** For the helpers' own Mac paths; a test uses `onMac` or `needsMac`. */
export const IS_MAC = process.platform === 'darwin';

/** `{ skip: onMac('…') }`: skipped on a Mac for `reason`, run everywhere else. */
export function onMac(reason: string): string | false {
  return IS_MAC ? reason : false;
}

/** `{ skip: needsMac() }`: a case with a Mac's real ps, sysctl or keeper. */
export function needsMac(): string | false {
  return IS_MAC ? false : 'needs a Mac';
}

/** What `/bin/ps -o <field>=` prints for `pid` in English and UTC, trimmed; null without a process. */
export function psField(pid: number, field: string): string | null {
  const asked = spawnSync('/bin/ps', ['-o', `${field}=`, '-p', String(pid)], {
    encoding: 'utf8',
    env: { LC_ALL: 'C', TZ: 'UTC' },
  });
  return asked.status === 0 ? asked.stdout.trim() : null;
}

/** The start of `pid` as skydeck records it on a Mac; null without a process. */
export function macProcStart(pid: number): number | null {
  const text = psField(pid, 'lstart');
  return text === null ? null : procStartFromLstart(text, 'utc');
}

/** The child of `launcher` that runs `bootstrap.mjs serve`, by its parent and command line; or null. */
export function macServeChild(launcher: number): number | null {
  const { stdout } = spawnSync('/bin/ps', ['-A', '-o', 'pid=,ppid=,command='], {
    encoding: 'utf8',
    env: { LC_ALL: 'C' },
    maxBuffer: 64 * 1024 * 1024,
  });
  for (const line of stdout.split('\n')) {
    const found = /^\s*(\d+)\s+(\d+)\s.*bootstrap\.mjs serve( |$)/.exec(line);
    if (found !== null && Number(found[2]) === launcher) return Number(found[1]);
  }
  return null;
}
