import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const origin = 'https://colorcoordinates.xyz';

for (const folder of ['color-coordinates', 'color-space']) {
  for (const [file, destinationPath] of [
    ['index.html', '/'],
    ['playground.html', '/playground.html'],
    ['studio.html', '/studio.html'],
  ]) {
    test(`${folder}/${file} forwards queries and fragments`, async () => {
      const path = `experiments/${folder}/${file}`;
      const html = await readFile(new URL(`../${path}`, import.meta.url), 'utf8');
      const destination = origin + destinationPath;
      const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)[1];
      assert.equal(canonical, destination);
      assert.ok(html.includes('<meta name="robots" content="noindex">'));
      assert.ok(html.includes(`<noscript><meta http-equiv="refresh" content="0;url=${destination}"></noscript>`));
      assert.ok(html.includes(`<a href="${destination}">Open Color Coordinates</a>`));
      const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

      for (const suffix of ['', '?ref=a%20b#rgb-blue', '?view=story&ref=shared#palette=a%2Bb']) {
        const routes = [`/${path}`];
        if (file === 'index.html') routes.push(`/portfolio/experiments/${folder}/`);
        for (const route of routes) {
          const { search, hash } = new URL(route + suffix, 'https://dehyde.github.io');
          const calls = [];
          runInNewContext(script, {
            URL,
            document: { querySelector: () => ({ href: canonical }) },
            location: { search, hash, replace: url => calls.push(url) },
          });
          assert.deepEqual(calls, [destination + suffix]);
        }
      }
    });
  }
}
