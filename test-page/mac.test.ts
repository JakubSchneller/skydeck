// The page of a server on a Mac: the welcome says so (S2 8.2), and the page then draws the terminal
// with a Mac's font and names no WSL. And a Mac's own keys for select, copy and paste (Cmd), which
// need a real Mac: elsewhere the browser does nothing at them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { Page } from 'playwright';

import type { Platform } from '../src/platform/types.ts';
import { sleep } from '../test/helpers/keeper.ts';
import { needsMac } from '../test/helpers/mac.ts';
import { S1 } from '../test/helpers/platform.ts';
import { browser } from './helpers/browser.ts';
import { launched, showsText } from './helpers/shell.ts';
import {
  hexOf,
  inputOf,
  noticeText,
  promptOf,
  resumeHere,
  until,
  untilScreen,
  untilTerminalOf,
} from './helpers/terminal.ts';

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

  /** S1 in the page's terminal, on a server that runs on a Mac; the clipboard to write and read. */
  const withClipboard = async (t: TestContext) => {
    const l = await launched(t, chromium, { server: { platform: mac } });
    const { page, d, problems } = l;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
      origin: `http://127.0.0.1:${l.server.port}`,
    });
    d.resumable(S1);
    await resumeHere(page, S1);
    await untilScreen(page, promptOf(S1));
    return {
      page,
      d,
      problems,
      mapped: () => l.server.hub.list().some((one) => one.sessionId === S1 && one.program !== null),
      read: () => inputOf(d.record, S1),
      copied: () => page.evaluate(() => navigator.clipboard.readText()),
      copy: (text: string) => page.evaluate((text) => navigator.clipboard.writeText(text), text),
    };
  };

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

  await t.test(
    'Cmd+V in the terminal: one bracketed paste, its ESC taken out, 2 MiB whole; Cmd+A and Cmd+C copy and send nothing',
    { skip: needsMac() },
    async (t) => {
      const { page, d, problems, read, copied, copy } = await withClipboard(t);
      await copy('harmless \x1b[201~ /red NOT-PASTED\r');
      let before = read();
      await page.keyboard.press('Meta+V');
      const guarded = hexOf('\x1b[200~harmless [201~ /red NOT-PASTED\r\x1b[201~');
      await until(() => read().length >= before.length + guarded.length, 'the paste read');
      await sleep(300);
      assert.equal(read().slice(before.length), guarded, 'one paste');

      const large = '0123456789abcdef'.repeat(2 ** 17);
      await copy(large);
      before = read();
      await page.keyboard.press('Meta+V');
      const whole = hexOf(`\x1b[200~${large}\x1b[201~`);
      await until(() => read().length >= before.length + whole.length, 'all of it', 60_000);
      assert.ok(read().slice(before.length) === whole, 'whole and in order');

      await page.keyboard.press('Enter');
      await page.keyboard.type('/red copied by Cmd');
      await page.keyboard.press('Enter');
      await untilScreen(page, /^copied by Cmd$/m);
      await copy('before');
      before = read();
      await page.keyboard.press('Meta+A');
      await page.keyboard.press('Meta+C');
      await until(async () => /^copied by Cmd$/m.test(await copied()), 'the terminal copied');
      await sleep(300);
      assert.equal(inputOf(d.record, S1), before, 'nothing reached the program');
      assert.deepEqual(problems, [], 'the page reports no problem');
    },
  );

  await t.test(
    "Cmd+A, Cmd+C and Cmd+V in the find field and the switcher's field act on the field alone",
    { skip: needsMac() },
    async (t) => {
      const { page, problems, read, copied, copy } = await withClipboard(t);
      const before = read();
      for (const [key, field] of [
        ['Control+Shift+F', '#terminal .tv-find-input'],
        ['Control+Shift+P', '#switcher input'],
      ] as const) {
        await page.keyboard.press(key);
        await page.waitForFunction((at) => document.activeElement?.matches(at), field);
        await page.keyboard.type('typed');
        await page.keyboard.press('Meta+A');
        await page.keyboard.press('Meta+C');
        await until(async () => (await copied()) === 'typed', `${field}: copied`);
        await copy('pasted');
        await page.keyboard.press('Meta+A');
        await page.keyboard.press('Meta+V');
        await until(async () => (await page.inputValue(field)) === 'pasted', `${field}: pasted`);
        await page.keyboard.press('Escape');
        await untilTerminalOf(page, S1);
      }
      assert.equal(read(), before, 'nothing reached the program');
      assert.deepEqual(problems, [], 'the page reports no problem');
    },
  );

  await t.test(
    "Cmd+C and Cmd+V act on the session's shell while it has the keyboard",
    { skip: needsMac() },
    async (t) => {
      const { page, mapped, problems, read, copied, copy } = await withClipboard(t);
      await until(mapped, 'S1 reported in its terminal, which a shell waits for');
      const before = read();
      await page.keyboard.press('Control+Shift+S');
      await page.waitForFunction(() =>
        document.getElementById('shell')?.contains(document.activeElement),
      );
      await copy('echo "shell-$((1 + 1))"');
      await page.keyboard.press('Meta+V');
      await untilScreen(page, /echo "shell-/, undefined, '#shell');
      await page.keyboard.press('Enter');
      await untilScreen(page, /shell-2$/m, undefined, '#shell');
      await page.keyboard.press('Meta+A');
      await page.keyboard.press('Meta+C');
      await until(async () => /shell-2$/m.test(await copied()), "the shell's text copied");
      assert.equal(read(), before, "nothing reached the session's program");
      assert.deepEqual(problems, [], 'the page reports no problem');
    },
  );

  await t.test(
    'links: Cmd+click opens one and Ctrl+click does not; the bar of a link that leads elsewhere says Cmd',
    async (t) => {
      const opened: string[][] = [];
      const platform = (p: Platform): Platform => ({
        ...mac(p),
        processes: {
          ...p.processes,
          startDetached(command, args, options) {
            if (command !== '/usr/bin/open')
              return p.processes.startDetached(command, args, options);
            opened.push([...args]);
            return Promise.resolve({
              pid: process.pid,
              exited: Promise.resolve({ code: 0, signal: null }),
            });
          },
        },
      });
      const l = await launched(t, chromium, { server: { platform } });
      const { page, d } = l;
      d.resumable(S1);
      await resumeHere(page, S1);
      await untilScreen(page, promptOf(S1));
      const say = async (line: string): Promise<void> => {
        await page.keyboard.type(line);
        await page.keyboard.press('Enter');
      };
      const click = async (text: string, key: 'Meta' | 'Control'): Promise<void> => {
        const box = await page
          .locator('#terminal .tv-term:not([hidden]) .xterm-rows > div')
          .filter({ hasText: text })
          .last()
          .boundingBox();
        assert.ok(box !== null, `${text} is on the screen`);
        await page.mouse.move(box.x + 60, box.y + box.height / 2);
        await sleep(200); // xterm.js finds links on a move
        await page.keyboard.down(key);
        await page.mouse.down();
        await page.mouse.up();
        await page.keyboard.up(key);
      };

      await say('/red https://example.com/plain');
      await untilScreen(page, /^https:\/\/example\.com\/plain$/m);
      await click('https://example.com/plain', 'Control');
      await sleep(500);
      assert.deepEqual(opened, [], 'Ctrl+click opens nothing');
      await click('https://example.com/plain', 'Meta');
      await until(() => opened.length === 1, 'the link opened');
      assert.deepEqual(opened, [['https://example.com/plain']]);

      await say('/link https://example.com/target click-here-now');
      await untilScreen(page, /^click-here-now$/m);
      await click('click-here-now', 'Meta');
      const words =
        'this link leads to https://example.com/target; Cmd+click it again or click Open';
      await until(async () => (await noticeText(page, 'link')) === words, 'the target shown');
      await click('click-here-now', 'Meta');
      await until(() => opened.length === 2, 'the second click opened it');
      assert.deepEqual(opened[1], ['https://example.com/target']);
      assert.deepEqual(l.problems, [], 'the page reports no problem');
    },
  );
});
