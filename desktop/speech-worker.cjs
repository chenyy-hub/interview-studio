'use strict';
const path = require('node:path');
const dir = process.argv[2];
const { OnlineRecognizer } = require(path.join(dir, 'node_modules/sherpa-onnx-node/streaming-asr.js'));
const engine = new OnlineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: path.join(dir, 'encoder-epoch-99-avg-1.int8.onnx'),
      decoder: path.join(dir, 'decoder-epoch-99-avg-1.onnx'),
      joiner: path.join(dir, 'joiner-epoch-99-avg-1.int8.onnx'),
    },
    tokens: path.join(dir, 'tokens.txt'), numThreads: 2, provider: 'cpu', debug: 0,
  },
  decodingMethod: 'greedy_search', enableEndpoint: true,
  rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: 0.85, rule3MinUtteranceLength: 18,
});
let pendingBytes = 0;
function acknowledge() {
  if (pendingBytes) process.send({ bytes: pendingBytes });
  pendingBytes = 0;
}
let stream, last = '', rate, idle;
function decode(finish) {
  while (engine.isReady(stream)) engine.decode(stream);
  const text = engine.getResult(stream).text.trim();
  const final = finish || engine.isEndpoint(stream);
  if (text && (final || text !== last)) process.send({ text, final });
  last = final ? '' : text;
  if (final) { stream = null; clearTimeout(idle); }
}
function end() {
  acknowledge();
  clearTimeout(idle);
  if (!stream) return;
  // WASAPI may stop producing frames entirely when the player stops.
  stream.acceptWaveform({ samples: new Float32Array(Math.ceil(rate * 0.7)), sampleRate: rate });
  stream.inputFinished();
  decode(true);
}
process.on('disconnect', () => process.exit(0));
process.on('message', msg => {
  if (msg.flush || msg.boundary) {
    end();
    if (msg.boundaryId) process.send({ boundaryId: msg.boundaryId });
    if (msg.flush) process.send({ flushed: true });
    return;
  }
  const { chunk } = msg;
  if (stream && rate !== msg.rate) end();
  rate = msg.rate;
  const samples = new Float32Array(chunk.length >> 1);
  let peak = 0;
  for (let i = 0; i < samples.length; ++i) {
    const value = chunk.readInt16LE(i * 2);
    peak = Math.max(peak, Math.abs(value));
    samples[i] = value / 32768;
  }
  if (peak > 8) {
    clearTimeout(idle);
    idle = setTimeout(end, 1200);
    if (!stream) {
      stream = engine.createStream();
      stream.acceptWaveform({ samples: new Float32Array(Math.round(rate * 0.32)), sampleRate: rate });
    }
  }
  if (stream) {
    stream.acceptWaveform({ samples, sampleRate: rate });
    if (engine.isReady(stream)) decode(false);
  }
  pendingBytes += chunk.length;
  // Bound IPC acknowledgements to about 10 per second for continuous audio.
  if (pendingBytes >= rate / 5) acknowledge();
});
process.send({ ready: true });
