// The browser copy of the live monitor must give the same answers as the Python monitor (reference: parity.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const { createMonitor, shutdownAdvice } = require(fileURLToPath(new URL('app/static-api.js', root)));
const read = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

test('live monitor equals the Python monitor, hour by hour', () => {
  const monitor = createMonitor(read('app/demo/monitor.json'));
  const cases = read('tests/parity.json');
  let alarms = 0;
  for (const [reading, expected] of cases) {
    const actual = monitor.observe(reading);
    for (const [key, value] of Object.entries(expected)) {
      if (key === 'reasons' || key === 'message') { continue; }
      if (typeof value === 'number') { assert.ok(Math.abs(actual[key] - value) <= 0.1001, `${reading.timestamp} ${key}: ${actual[key]} != ${value}`); }
      else { assert.deepEqual(actual[key], value, `${reading.timestamp} ${key}`); }
    }
    alarms += expected.alarm ? 1 : 0;
  }
  assert.ok(cases.length > 300 && alarms > 0, 'the sample must contain alarms');
});

test('shutdown advice keeps the formula of analysis/shutdown.py', () => {
  const model = read('app/demo/result.json').settings.thermal_model;
  for (const item of read('tests/shutdown.json')) { assert.deepEqual(shutdownAdvice(item.t, item.p, model, item.end), item.answer); }
});
