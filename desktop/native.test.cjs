const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

test('desktop bridge validates senders, persists real documents and uses Pika screenshot methods', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-native-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'fixture.txt');fs.writeFileSync(source, 'Invented local document for the import test.');
  fs.writeFileSync(path.join(directory, 'studio-state.json'), JSON.stringify({ privacy: { enabled: true, selfTest: { version: 'synthetic-saved-version' } } }));
  const handlers = new Map();let captured = 0, holdStream = false, failDeep = false, speechReady = false, meetingId = null;
  const starts = [];
  const sent = [];
  const window = { isDestroyed: () => false, show() {}, focus() {}, loadURL: async () => {}, webContents: { getURL: () => pathToFileURL(path.join(directory, 'desktop/index.html')).href, send: (...args) => sent.push(args) } };
  const electron = { app: { getAppPath: () => directory, getPath: () => directory, on: () => {} }, BrowserWindow: { getAllWindows: () => [window] },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [source] }) },
    nativeImage: { createFromPath: () => ({
      isEmpty: () => false, getSize: () => ({ width:1920, height:1080 }),
      resize: ({width}) => { assert.equal(width,320); return { toDataURL: () => 'data:image/png;base64,preview' }; }
    }) },
    screen: { getAllDisplays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }] },
    systemPreferences: { getMediaAccessStatus: () => 'not-determined' }, Menu: { buildFromTemplate: list => list, setApplicationMenu: () => {} } };
  let modelReady = false;
  const cm = { credentials: {}, getAiResponseLanguage: () => 'English', getSttProvider: () => 'deepgram', getDeepgramApiKey: () => speechReady ? 'synthetic-key' : '', resolveModelUse: () => modelReady ? { model: 'fixture-model', connection: { name: 'Fixture', apiKey: 'not-a-real-key' } } : { error: 'Choose a model' } };
  const contexts = [], prompts = [];
  const llm = { streamChat: async function* (_question, _images, context, _system, options) {
    contexts.push(context); prompts.push(_system);
    if (failDeep && _system.includes('解释原理')) throw new Error('Synthetic deep-column failure');
    if (holdStream) await new Promise(resolve => options.signal.addEventListener('abort', resolve, { once: true }));
    yield 'Synthetic provider text';
  } };
  const originalLoad = Module._load;
  Module._load = function(name, parent, isMain) {
    if (name === 'electron') return electron;
    if (name.replaceAll('\\','/').endsWith('/lib/audio-pipeline.js')) return { reconfigureSttProvider: async () => {} };
    if (name.replaceAll('\\','/').endsWith('/lib/transcript-assembler.js')) return { flushBufferedTranscriptTurn: async () => {}, scheduleBufferedTranscriptFlush() {} };
    if (name.replaceAll('\\','/').endsWith('/services/KeybindManager.js')) return { KeybindManager: { getInstance: () => ({ shouldRegister: () => true, registerGlobalShortcuts() {}, studioRegisteredAccelerators: new Set() }) } };
    if (name.replaceAll('\\','/').endsWith('/lib/screenshot-capture.js')) return { takeScreenshot: state => state.takeScreenshot(), takeSelectiveScreenshot: async state => { await state.cropperWindowHelper.showCropper(); return state.takeSelectiveScreenshot(); } };

    if (name.replaceAll('\\', '/').endsWith('/services/CredentialsManager.js')) return { CredentialsManager: { getInstance: () => cm } };
    if (name.replaceAll('\\', '/').endsWith('/services/connectionSecrets.js')) return { redactConnectionError: error => error };
    return originalLoad.apply(this, arguments);
  };
  t.after(() => { Module._load = originalLoad; });
  const { install } = require('./native.cjs');
  install({ cropperWindowHelper: { showCropper: async () => ({x:0,y:0,width:100,height:100}) }, windowHelper: { getLauncherWindow: () => window }, getCurrentMeetingId: () => meetingId, getNativeAudioStatus: () => ({}), startMeeting: async metadata => starts.push(metadata),
    processingHelper: { getLLMHelper: () => llm }, getIntelligenceManager: () => ({ getFormattedContext: () => 'Synthetic transcript' }),
    takeScreenshot: async () => { captured++;return '/synthetic/screen.png'; }, takeSelectiveScreenshot: async () => { captured++;return '/synthetic/area.png'; },
    getImagePreview: async () => 'data:image/png;base64,fixture' });
  const frame = { url: pathToFileURL(path.join(directory, 'desktop/index.html')).href };
  const sender = { mainFrame: frame };
  const invoke = (name, data) => handlers.get('studio:' + name)({ senderFrame: frame, sender }, data);
  assert.equal((await invoke('status')).model, null);
  assert.equal((await invoke('status')).preparation.language, 'Chinese');
  assert.equal((await invoke('status')).appearance.theme, 'light');
  assert.equal((await invoke('appearance', { theme: 'dark', overlayOpacity: -0.1 })).success, false);
  assert.equal((await invoke('appearance', { theme: 'dark', overlayOpacity: 0.65 })).success, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'studio-state.json'))).appearance, { theme: 'dark', overlayOpacity: 0.65, overlayTextOpacity: 1, overlayFontSize: 15 });
  assert.equal((await handlers.get('set-overlay-opacity')({ senderFrame: frame, sender }, 0.55)).success, true);
  assert.equal((await invoke('status')).appearance.overlayOpacity, 0.55);
  assert.equal((await handlers.get('set-overlay-opacity')({ senderFrame: { url: 'https://untrusted.example' }, sender }, 0.9)).success, false);
  assert.equal((await invoke('preparation', { language: 'unknown' })).success, false);
  assert.equal((await invoke('preparation', { resumeDocumentId: 'missing' })).success, false);
  assert.equal((await invoke('status')).privacy.selfTest.version, 'synthetic-saved-version');
  assert.equal((await invoke('privacy-test', { client: 'feishu', version: '', capture: 'screen', result: 'passed' })).success, false);
  assert.equal((await invoke('performance', { mode: 'invented' })).success, false);
  await invoke('performance', { mode: 'balanced' }); assert.equal((await invoke('status')).performance.mode, 'balanced');
  assert.equal((await invoke('status')).captureSettings.captureMicrophone, false);
  assert.equal((await invoke('start')).success, false);
  assert.equal(starts.length, 0);
  assert.equal((await invoke('status')).needsConfiguration, true);
  speechReady = true;
  assert.equal((await invoke('start')).success, true);
  assert.equal(starts[0].audio.outputDeviceId, process.platform === 'win32' ? 'default' : 'sck');
  assert.equal(starts[0].audio.captureMicrophone, false);
  const audio = { backend: 'auto', captureMicrophone: true, inputDeviceId: 'synthetic-mic', outputDeviceId: 'synthetic-speaker' };
  await invoke('audio-preferences', audio);
  await invoke('start');
  assert.deepEqual(starts[1].audio, { captureMicrophone: true, inputDeviceId: 'synthetic-mic', outputDeviceId: 'synthetic-speaker' });
  meetingId = 'synthetic-meeting';
  assert.equal((await invoke('audio-preferences', { ...audio, captureMicrophone: false })).success, false);
  meetingId = null;
  const denied = await handlers.get('studio:status')({ senderFrame: { url: 'https://untrusted.example' }, sender });
  assert.equal(denied.success, false);
  assert.deepEqual(await handlers.get('get-input-devices')({ senderFrame: { url: 'https://untrusted.example' }, sender }), []);
  const capture = await invoke('capture', { area: true });
  assert.equal(capture.width,1920); assert.equal(capture.height,1080);
  assert.equal(capture.preview,'data:image/png;base64,preview');
  assert.equal(capture.path, '/synthetic/area.png');assert.equal(captured, 1);
  await invoke('preferences', { notes: 'Invented profile', glossary: '', autoAnswer: false });
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'studio-state.json'))).notes, 'Invented profile');
  const imported = await invoke('import');assert.equal(imported.added.length, 1);assert.equal(imported.failed.length, 0);
  assert.equal((await invoke('documents'))[0].name, 'fixture.txt');
  const repeated = await invoke('import', { kind: 'resume' });
  assert.equal(repeated.added.length, 0); assert.equal(repeated.duplicates.length, 1);
  assert.equal((await invoke('documents')).length, 1);
  assert.equal((await invoke('status')).preparation.resumeDocumentId, imported.added[0].id);
  await invoke('preparation', { company: 'Synthetic company', role: 'Synthetic role', jobDescription: 'Synthetic job description', language: 'English', resumeDocumentId: imported.added[0].id });
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'studio-state.json'))).preparation.company, 'Synthetic company');
  for await (const _part of llm.streamChat('An overlay question', [], 'Existing overlay context')) {}
  assert.ok(contexts.at(-1).includes('Invented profile'));
  assert.ok(contexts.at(-1).includes('Invented local document'));
  assert.ok(contexts.at(-1).includes('Existing overlay context'));
  modelReady = true;
  for (const question of ['请识别截图中的题目，直接给出答案与必要解释。','请识别截图中的题目，先给出答案，再说明关键步骤。看不清的部分请明确指出。']) {
    const result = await invoke('ask', { id:'absent-image',task:'written',question,images:[] });
    assert.equal(result.success,false);
    assert.match(result.error,/缺少图片/);
  }
  assert.equal((await invoke('image-preview',{path:'unauthorized.png'})).success,false);
  assert.equal((await invoke('last-images',{id:'absent-image'})).success,false);
  for (const question of ['请识别截图中的题目，直接给出答案与必要解释。','请识别截图中的题目，先给出答案，再说明关键步骤。看不清的部分请明确指出。']) {
    const result = await invoke('ask', { id:'absent-image',task:'written',question,images:[] });
    assert.equal(result.success,false);
    assert.match(result.error,/缺少图片/);
  }
  assert.equal((await invoke('image-preview',{path:'unauthorized.png'})).success,false);
  assert.equal((await invoke('last-images',{id:'absent-image'})).success,false);
  assert.equal((await invoke('ask', { id: 'native-success', task: 'interview', question: 'Synthetic question' })).success, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((contexts.at(-1).match(/\[STUDIO_CONTEXT\]/g) || []).length, 1);
  assert.equal((await invoke('records'))[0].answers.quick, 'Synthetic provider text');
  assert.equal((await invoke('status')).generation.quick, 'Synthetic provider text');
  assert.equal((await invoke('status')).generation.running, false);
  assert.match(prompts.at(-1), /Answer in English/); assert.match(contexts.at(-1), /Synthetic job description/);
  const sourceInfo = (await invoke('records'))[0].sources.quick.find(s => s.id === imported.added[0].id);
  assert.equal(sourceInfo.complete, true);
  assert.match((await invoke('document-text', sourceInfo)).text, /Invented local document/);
  assert.equal((await invoke('document-text', { ...sourceInfo, hash: 'wrong-version' })).success, false);
  await invoke('ask', { id: 'isolated-written', task: 'written', question: 'Synthetic practice question' });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!contexts.at(-1).includes('Invented profile')); assert.ok(!contexts.at(-1).includes('Invented local document')); assert.ok(!contexts.at(-1).includes('Synthetic transcript'));
  failDeep = true;
  await invoke('ask', { id: 'partial-answer', task: 'interview', question: 'Synthetic dual question', dual: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await invoke('records'))[0].partial, true);
  assert.equal((await invoke('records'))[0].answers.quick, 'Synthetic provider text');
  failDeep = false;
  window.webContents.send('native-audio-transcript', { segmentId: 'synthetic-turn', speaker: 'them', text: 'Synthetic speech', final: true, timestamp: 1 });
  assert.equal((await invoke('status')).transcripts[0].text, 'Synthetic speech');
  holdStream = true;
  await invoke('ask', { id: 'cancel-on-reset', task: 'interview', question: 'Synthetic question' });
  window.webContents.send('session-reset');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await invoke('status')).transcripts.length, 0);
  assert.equal((await invoke('status')).generation, null);
  assert.ok(sent.some(([, data]) => data?.id === 'cancel-on-reset' && data.kind === 'done' && data.ok === false));
  modelReady = false;
  await invoke('documents', { remove: imported.added[0].id });assert.equal((await invoke('documents')).length, 0);
  assert.equal((await invoke('status')).preparation.resumeDocumentId, '');
  const answer = await invoke('ask', { id: 'no-model', task: 'interview', question: 'test' });
  assert.equal(answer.success, false);assert.equal(answer.error, 'Choose a model');
});
