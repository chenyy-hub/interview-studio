'use strict';
// Run through the packaged Electron Node binary. No microphone or network.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(process.argv[2]);
const { LocalSpeech } = require(path.join(root, 'app.asar/desktop/local-speech.cjs'));
process.env.STUDIO_SPEECH_CHECK = '1';
const speech = new LocalSpeech(path.join(root, 'studio-asr'));
const deadline = setTimeout(() => { speech.stop(); process.exitCode = 1; }, 30000);
speech.on('error', error => { throw error; });
speech.once('ready', async () => {
  try {
    speech.setSampleRate(48000);
    for (let i = 0; i < 60; i++) speech.write(Buffer.alloc(1920, 1));
    const first = speech.finishTurn();
    assert.equal(speech.finishTurn(), first);
    await first;
    assert.equal(speech.pending, 0);
    speech.write(Buffer.alloc(1920, 1));
    await speech.drainFinal();
    assert.equal(speech.pending, 0);
    console.log('Packaged streaming model loaded and segmented and flushed 61 synthetic packets');
  } finally { clearTimeout(deadline); speech.stop(); }
});
speech.start();
