'use strict';
const { EventEmitter } = require('node:events');
const { fork } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function localModel() {
  if (!process.resourcesPath) return null;
  const dir = path.join(process.resourcesPath, 'studio-asr');
  const native = process.platform === 'darwin' && process.arch === 'arm64' ? 'darwin-arm64'
    : process.platform === 'win32' && process.arch === 'x64' ? 'win-x64' : null;
  if (!native) return null;
  const libs = native === 'darwin-arm64' ? ['libonnxruntime.dylib', 'libsherpa-onnx-c-api.dylib']
    : ['onnxruntime.dll', 'sherpa-onnx-c-api.dll'];
  const files = ['encoder-epoch-99-avg-1.int8.onnx', 'decoder-epoch-99-avg-1.onnx',
    'joiner-epoch-99-avg-1.int8.onnx', 'tokens.txt', 'node_modules/sherpa-onnx-node/streaming-asr.js',
    ...[...libs, 'sherpa-onnx.node'].map(file => 'node_modules/sherpa-onnx-' + native + '/' + file)];
  return files.every(name => fs.existsSync(path.join(dir, name))) ? dir : null;
}

// A separate process keeps CPU inference and the model's native libraries out of Electron.
class LocalSpeech extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    this.rate = 48000;
    this.sequence = 0;
  }
  setRecognitionLanguage() {}
  setSampleRate(rate) { if (rate >= 8000 && rate <= 192000) this.rate = rate; }
  start() {
    if (this.child) return;
    const child = this.child = fork(path.join(__dirname, 'speech-worker.cjs'), [this.dir], {
      windowsHide: true, serialization: 'advanced', stdio: ['ignore','ignore',process.env.STUDIO_SPEECH_CHECK === '1' ? 'inherit' : 'ignore','ipc'],
      env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, ELECTRON_RUN_AS_NODE: '1' },
    });
    this.pending = 0;
    const fail = () => {
      if (this.child !== child) return;
      this.stop();
      this.emit('error', new Error('本机识别未能运行，请暂停后继续，或结束后选择其他语音服务。'));
    };
    this.timeout = setTimeout(fail, 15000);
    child.on('exit', fail).on('error', fail);
    child.on('message', event => {
      if (this.child !== child) return;
      if (event.ready) { clearTimeout(this.timeout); this.emit('ready'); }
      if (event.bytes) this.pending -= event.bytes;
      if (event.text) this.emit('transcript', { text: event.text, isFinal: !!event.final, boundary: !!event.final });
      if (event.boundaryId === this.boundary?.id && event.boundaryId) this.boundary.finish();
      if (event.flushed) this.complete?.();
    });
  }
  write(chunk) {
    if (!this.child?.connected || this.flushing || !chunk.length) return;
    this.pending += chunk.length;
    if (this.pending > this.rate * 2 * 10) {
      this.stop();
      this.emit('error', new Error('本机识别积压超过 10 秒，请暂停后继续。'));
      return;
    }
    this.child.send({ chunk, rate: this.rate });
  }
  notifySpeechEnded() { if (this.child?.connected && !this.flushing) this.child.send({ boundary: true }); }
  finishTurn() {
    if (this.boundary) return this.boundary.promise;
    if (!this.child?.connected || this.flushing) return Promise.resolve();
    const id = ++this.sequence;
    const boundary = this.boundary = { id };
    boundary.promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => boundary.finish(new Error('本机识别仍在处理上一句，请稍后再试。')), 2300);
      boundary.finish = error => {
        clearTimeout(timer);
        this.boundary = null;
        if (error) reject(error); else resolve();
      };
    });
    this.child.send({ boundary: true, boundaryId: id });
    return boundary.promise;
  }
  drainFinal() {
    if (!this.child?.connected) return Promise.resolve();
    if (!this.flushing) {
      this.flushing = new Promise(resolve => {
        const timeout = setTimeout(() => {
          this.stop();
          this.emit('error', new Error('等待本机语音识别超时，最后一句可能不完整。'));
        }, 2300);
        this.complete = () => { clearTimeout(timeout); resolve(); };
      });
      this.child.send({ flush: true });
    }
    return this.flushing;
  }
  stop() {
    clearTimeout(this.timeout);
    const child = this.child;
    this.child = null;
    this.boundary?.finish();
    this.complete?.();
    this.complete = this.flushing = null;
    child?.kill();
  }
}
module.exports = { LocalSpeech, localModel };
