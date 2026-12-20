'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LocalSpeech } = require('./local-speech.cjs');
const { preferences } = require('./transcription-control.cjs');

test('short segmentation is supported alongside saved long or manual turns', () => {
  for (const silenceMs of [1500, 10000, 30000, 60000]) {
    assert.equal(preferences({ silenceMs }).silenceMs, silenceMs);
    assert.equal(preferences({ mode: 'manual', silenceMs }).mode, 'manual');
  }
});

test('local stream drains once, ignores further writes until stopped and uses the device rate', async () => {
  const sent = [];
  const stt = new LocalSpeech('fixture');
  stt.child = { connected: true, send: value => sent.push(value), kill() {} };
  stt.pending = 0;
  stt.setSampleRate(44100);
  stt.write(Buffer.alloc(100));
  assert.equal(sent[0].rate, 44100);
  const result = stt.drainFinal();
  assert.equal(stt.drainFinal(), result);
  stt.write(Buffer.alloc(100));
  assert.deepEqual(sent.slice(1), [{ flush: true }]);
  stt.complete();
  await result;
  stt.stop();
  assert.equal(stt.child, null);
});

test('local speech overload is bounded and visible to the user', () => {
  const stt = new LocalSpeech('fixture');
  let killed = false, error;
  stt.child = { connected: true, kill() { killed = true; } };
  stt.on('error', e => { error = e; });
  stt.pending = 0;
  stt.write(Buffer.alloc(48000 * 2 * 11));
  assert.ok(killed);
  assert.match(error.message, /积压/);
});
