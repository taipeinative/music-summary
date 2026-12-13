const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeAudio {
  constructor(src) {
    this.src = src; this.paused = true; this.currentTime = 0; this.duration = 30; this.listeners = {};
    FakeAudio.created.push(this);
  }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  emit(type) { const listeners = this.listeners[type] || []; this.listeners[type] = []; listeners.forEach((listener) => listener()); }
  play() {
    if (FakeAudio.rejectWith) return Promise.reject(Object.assign(new Error('blocked'), { name: FakeAudio.rejectWith }));
    this.paused = false; return Promise.resolve();
  }
  pause() { this.paused = true; }
}

function fakeButton() {
  const classes = new Set();
  const attributes = {};
  const icon = { innerHTML: '' };
  return {
    classes, attributes, icon, disabled: false, innerHTML: '', props: {},
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    setAttribute(name, value) { attributes[name] = String(value); },
    style: { setProperty(name, value) { this.owner.props[name] = value; } },
    querySelector: (selector) => (selector === '.gallery-play-icon' ? icon : null)
  };
}

function setup() {
  FakeAudio.created = []; FakeAudio.rejectWith = null;
  const context = vm.createContext({ Audio: FakeAudio, URLSearchParams, setTimeout, clearTimeout, PortalModel: require('../public/js/portal-model'), PortalGallery: require('../public/js/gallery-model'), PortalEnums: require('../src/enums.json') });
  for (const file of ['js/app-config.js', 'js/api-client.js', 'app.js', 'js/gallery-ui.js']) {
    let source = fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
    if (file === 'app.js') source = source.slice(0, source.indexOf("$('login-form').addEventListener('submit', handleLogin);"));
    vm.runInContext(source, context, { filename: file });
  }
  const run = (source) => vm.runInContext(source, context);
  const pending = [];
  context.fetched = [];
  context.portalRequest = 1;
  context.errors = [];
  run('portalError = (error) => errors.push(error.message);');
  context.fetchJson = (url) => new Promise((resolve, reject) => { context.fetched.push(url); pending.push({ resolve, reject }); });
  const button = () => { const value = fakeButton(); value.style.owner = value; return value; };
  const prefs = { mode: 'songs', groupBy: 'vocal', search: '', sort: [], filters: [] };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const start = async (target, key = '4', label = 'Unknown') => {
    const promise = context.portalToggleGalleryPlayback(target, prefs, { key, label }, 1);
    return { promise, respond: async (tracks) => { pending.shift().resolve({ tracks }); await promise; await flush(); } };
  };
  return { context, run, button, start, flush };
}

const tracks = (...ids) => ids.map((id) => ({ songId: id, title: `Song ${id}`, audio: `https://example.test/${id}.m4a` }));

test('Section playback advances in order, skips broken previews and stops after the last track without looping', async () => {
  const { context, run, button, start, flush } = setup();
  const play = button();
  const request = await start(play);
  assert.equal(play.attributes['aria-busy'], 'true');
  assert.match(context.fetched[0], /^\/api\/v1\/gallery\/queue\?/);
  assert.equal(new URLSearchParams(context.fetched[0].split('?')[1]).get('group'), '4');
  await request.respond(tracks(1, 2, 3));
  assert.deepEqual(FakeAudio.created.map((audio) => audio.src), ['https://example.test/1.m4a']);
  assert.ok(play.classes.has('playing'));
  assert.match(play.attributes['aria-label'], /Pause previews in Unknown \(1 of 3: Song 1\)/);
  FakeAudio.created[0].currentTime = 15; FakeAudio.created[0].emit('timeupdate');
  assert.equal(play.props['--progress'], '50');
  FakeAudio.created[0].emit('ended'); await flush();
  assert.equal(play.props['--progress'], '0');
  FakeAudio.created[1].emit('error'); await flush();
  assert.equal(FakeAudio.created.length, 3);
  assert.match(play.attributes['aria-label'], /3 of 3: Song 3/);
  FakeAudio.created[2].emit('ended'); await flush();
  assert.equal(FakeAudio.created.length, 3, 'The queue must not restart after the last track.');
  assert.equal(run('portalGalleryPlayer'), null);
  assert.ok(!play.classes.has('playing') && !play.classes.has('is-active'));
  assert.match(play.attributes['aria-label'], /^Play previews in Unknown$/);
  // Late events from finished tracks cannot restart or advance the queue.
  FakeAudio.created[0].emit('ended'); FakeAudio.created[2].emit('error'); await flush();
  assert.equal(FakeAudio.created.length, 3);
});

test('Section button pauses and resumes; another section, detail audio and navigation stop it', async () => {
  const { context, run, button, start, flush } = setup();
  const first = button();
  await (await start(first)).respond(tracks(1, 2));
  await context.portalToggleGalleryPlayback(first, {}, { key: '4', label: 'Unknown' }, 1);
  assert.ok(FakeAudio.created[0].paused);
  assert.match(first.attributes['aria-label'], /^Resume previews in Unknown/);
  await context.portalToggleGalleryPlayback(first, {}, { key: '4', label: 'Unknown' }, 1);
  assert.ok(!FakeAudio.created[0].paused);
  assert.equal(context.fetched.length, 1, 'Resuming must not refetch the queue.');

  const second = button();
  await (await start(second, '1', 'Female')).respond(tracks(9));
  assert.ok(FakeAudio.created[0].paused);
  assert.ok(!first.classes.has('is-active'));
  assert.equal(FakeAudio.created.at(-1).src, 'https://example.test/9.m4a');

  const detailButton = { ...button(), closest: () => ({ dataset: { audioUrl: 'https://example.test/detail.m4a' }, querySelector: () => null }) };
  detailButton.style.owner = detailButton;
  context.toggleDetailAudio(detailButton);
  assert.equal(run('portalGalleryPlayer'), null);
  assert.ok(FakeAudio.created[1].paused);
  assert.ok(!second.classes.has('is-active'));

  const third = button();
  await (await start(third)).respond(tracks(4));
  assert.ok(FakeAudio.created.at(-2).paused, 'Starting a section stops detail audio.');
  run('stopSectionAudio()');
  assert.equal(run('portalGalleryPlayer'), null);
  assert.ok(FakeAudio.created.at(-1).paused);
  await flush();
});

test('Section queue ignores stale responses, disables empty sections and stops when autoplay is blocked', async () => {
  const { context, run, button, start } = setup();
  const stale = button();
  const pending = await start(stale);
  run('stopGalleryAudio()');
  await pending.respond(tracks(1));
  assert.equal(FakeAudio.created.length, 0);

  const empty = button();
  await (await start(empty, 'x', 'Jazz')).respond([]);
  assert.equal(empty.disabled, true);
  assert.equal(empty.attributes['aria-label'], 'No preview tracks in Jazz');

  FakeAudio.rejectWith = 'NotAllowedError';
  const blocked = button();
  await (await start(blocked)).respond(tracks(1, 2, 3));
  assert.equal(FakeAudio.created.length, 1, 'A blocked autoplay must not race through the queue.');
  assert.equal(run('portalGalleryPlayer'), null);
});
