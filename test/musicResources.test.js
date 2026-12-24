const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const { text } = require('node:stream/consumers');
const {
  beginPlayback, openMusicStream, registerMusicCleanup, shutdownMusicResources, trackTranscoder,
} = require('../src/utils/musicResources');

const idle = 'setTimeout(() => process.exit(2), 10000)';
const worker = `process.stdout.write(String(process.pid)); ${idle}`;

function setup(t) {
  const events = new EventEmitter();
  registerMusicCleanup(events);
  t.after(shutdownMusicResources);
  return events;
}

function assertStopped(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
}

test('only terminal events for the current playback release its resources', t => {
  const events = setup(t);
  const queue = {};
  const other = beginPlayback({}, {});
  for (const name of ['playerFinish', 'playerSkip', 'playerError', 'emptyQueue', 'disconnect', 'queueDelete']) {
    const track = {};
    const signal = beginPlayback(queue, track);
    events.emit('playerPause', queue);
    events.emit('playerFinish', queue, {});
    events.emit('playerError', queue, Error(), {});
    assert.equal(signal.aborted, false);
    if (name === 'playerError') events.emit(name, queue, Error(), track);
    else events.emit(name, queue, track);
    assert.equal(signal.aborted, true, name);
  }
  assert.equal(other.aborted, false);
});

test('replacing the same track cancels pending startup, not the new playback', async t => {
  setup(t);
  const queue = {};
  const track = {};
  const signal = beginPlayback(queue, track);
  const pending = openMusicStream(process.execPath, ['-e', idle], { signal });
  const next = beginPlayback(queue, track);
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(openMusicStream(process.execPath, ['-e', idle], { signal }), { name: 'AbortError' });
  assert.equal(next.aborted, false);
});

test('stream preserves the first bytes and handles empty, missing and timed-out workers', async t => {
  setup(t);
  const run = (code, options) => openMusicStream(process.execPath, ['-e', code], options);
  const output = await run('process.stdout.write("first"); process.stdout.write("last")');
  assert.equal(await text(output), 'firstlast');
  await assert.rejects(run('process.exit(1)'), /ended before producing data/);
  await assert.rejects(openMusicStream('missing-discordbot-test-command', []), { code: 'ENOENT' });
  await assert.rejects(run(idle, { timeoutMs: 30 }), /timed out/);
});

test('skip closes the downloader and transcoder even with no stream consumer', async t => {
  const events = setup(t);
  const track = {};
  const queue = {};
  const signal = beginPlayback(queue, track);
  const output = await openMusicStream(process.execPath, ['-e', worker], { signal });
  const pid = Number(output.read().toString());
  const child = spawn(process.execPath, ['-e', idle], { stdio: 'ignore' });
  t.after(() => { if (child.exitCode == null && !child.signalCode) child.kill('SIGKILL'); });
  const closed = once(child, 'close');
  queue.dispatcher = { dsp: { source: { process: child } } };
  await trackTranscoder(new EventEmitter(), queue, track);
  events.emit('playerSkip', queue, track);
  await closed;
  assert.ok(child.signalCode);
  assert.equal(output.destroyed, true);
  await shutdownMusicResources();
  assertStopped(pid);
  assertStopped(child.pid);
});

test('transcoder exit cancels only its own upstream source', async t => {
  setup(t);
  const queue = {};
  const track = {};
  const signal = beginPlayback(queue, track);
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
  const closed = once(child, 'close');
  const stream = Object.assign(new EventEmitter(), { process: child });
  await trackTranscoder(stream, queue, track);
  await closed;
  assert.equal(signal.aborted, true);
  assert.equal(stream.listenerCount('close'), 0);
});

test('shutdown reaps a worker even when it ignores SIGTERM', async t => {
  setup(t);
  const output = await openMusicStream(process.execPath, ['-e', `process.on("SIGTERM", () => {}); ${worker}`]);
  const pid = Number(output.read().toString());
  await shutdownMusicResources();
  assertStopped(pid);
});
