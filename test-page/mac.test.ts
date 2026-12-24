// The page of a server on a Mac: the welcome says so (S2 8.2.2), and the page then draws the
// terminal with a Mac's font and names no WSL. The server's platform says 'mac'; the browser's own
// system decides nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Page } from 'playwright';

import type { Platform } from '../src/platform/types.ts';
import { S1 } from '../test/helpers/platform.ts';
import { browser } from './helpers/browser.ts';
import { launched, showsText } from './helpers/shell.ts';
import { promptOf, resumeHere, untilScreen } from './helpers/terminal.ts';

const mac = (p: Platform): Platform => ({ ...p, system: 'mac' });

/** The computed font of the shown terminal's rows, and the page's `--term-font`. */
function fonts(page: Page): Promise<{ terminal: string; page: string }> {
  return page.evaluate(() => {
    const rows = document.querySelector('#terminal .tv-term:not([hidden]) .xterm-rows');
    return {
      terminal: rows === null ? '' : getComputedStyle(rows).fontFamily,
      page: getComputedStyle(document.documentElement).getPropertyValue('--term-font').trim(),
    };
  });
}

test('the page of a server on a Mac', async (t) => {
  const chromium = await browser(t);

  await t.test("the terminal's font is Menlo on a Mac, today's list elsewhere", async (t) => {
    for (const system of ['mac', undefined] as const) {
      const l = await launched(t, chromium, {
        server: { platform: (p) => ({ ...p, system }) },
      });
      l.d.resumable(S1);
      await resumeHere(l.page, S1);
      await untilScreen(l.page, promptOf(S1));
      const { terminal, page } = await fonts(l.page);
      const first = system === 'mac' ? /^Menlo, Monaco, monospace$/ : /^["']Cascadia Mono["'], /;
      assert.match(terminal, first);
      assert.match(page, first);
      assert.deepEqual(l.problems, [], 'the page reports no problem');
    }
  });

  await t.test(
    'the server gone, and back after a restart of the Mac: no word of WSL',
    async (t) => {
      const l = await launched(t, chromium, { server: { platform: mac } });
      const port = l.server.port;
      await l.server.stop('the test stops it');
      const gone = await showsText(l.page, '#gone-text', /not answering/, 4000);
      assert.match(
        gone,
        /keep running unless the Mac has restarted\. To get back, open a terminal and run: skydeck window$/,
      );
      await l.d.start({
        port,
        platform: (p) => ({ ...mac(p), proc: { ...p.proc, bootId: () => 'another-boot-id' } }),
      });
      await showsText(
        l.page,
        '#info-text',
        /^The Mac has restarted since \d\d:\d\d:\d\d: the sessions that were running have ended\.$/,
      );
    },
  );

  await t.test('the quick switcher without a command: until the Mac restarts', async (t) => {
    const l = await launched(t, chromium, { server: { platform: mac } });
    await l.page.click('#switch-button');
    await l.page.keyboard.type('> nothing');
    await l.page.waitForFunction(() => document.body.innerText.includes('No command matches.'));
    const text = await l.page.evaluate(() => document.body.innerText); // what is shown only
    assert.match(text, /restore banner, until the Mac restarts\./);
    assert.doesNotMatch(text, /WSL/);
  });
});
