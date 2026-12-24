const { spawn } = require('node:child_process');
const { PassThrough, pipeline } = require('node:stream');

const sessions = new Map();
const workers = new Map();

function releasePlayback(queue, track) {
  const session = sessions.get(queue);
  if (!session || (track && session.track !== track)) return;
  sessions.delete(queue);
  session.controller.abort();
}

function beginPlayback(queue, track) {
  releasePlayback(queue);
  const controller = new AbortController();
  sessions.set(queue, { track, controller });
  return controller.signal;
}

function registerMusicCleanup(events) {
  events.on('playerFinish', releasePlayback);
  events.on('playerSkip', releasePlayback);
  events.on('playerError', (queue, _error, track) => releasePlayback(queue, track));
  events.on('emptyQueue', queue => {
    if (!queue.currentTrack) releasePlayback(queue);
  });
  events.on('queueDelete', queue => releasePlayback(queue));
  events.on('disconnect', queue => releasePlayback(queue));
}

function manageWorker(child, group = false) {
  const running = () => workers.has(child) && child.pid && child.exitCode == null && child.signalCode == null;
  let timer;
  function send(signal) {
    if (!running()) return;
    try {
      // Only signal groups created by our own detached spawn, never the bot's group.
      if (group) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if (error.code !== 'ESRCH') console.warn('[Music cleanup]', error.message);
    }
  }
  function stop() {
    if (!running() || timer) return;
    send('SIGTERM');
    timer = setTimeout(() => send('SIGKILL'), 600);
    timer.unref();
  }
  const closed = new Promise(resolve => {
    child.once('close', () => {
      clearTimeout(timer);
      workers.delete(child);
      resolve();
    });
  });
  workers.set(child, { stop, closed });
  return stop;
}

async function trackTranscoder(stream, queue, track) {
  // discord-player pipes into FFmpeg without propagating downstream cancellation.
  const child = queue.dispatcher?.dsp?.source?.process ?? stream.process;
  if (child?.pid && child.exitCode == null && child.signalCode == null) {
    const stop = manageWorker(child);
    const session = sessions.get(queue);
    if (!session || session.track !== track || session.controller.signal.aborted) {
      stop();
    } else {
      const { signal } = session.controller;
      signal.addEventListener('abort', stop, { once: true });
      stream.once('close', stop);
      // An exited transcoder can leave its input blocked on a full pipe.
      child.once('exit', () => session.controller.abort());
      child.once('close', () => {
        signal.removeEventListener('abort', stop);
        stream.off('close', stop);
      });
    }
  }
  return { stream };
}

async function openMusicStream(command, args, { signal, timeoutMs = 20_000 } = {}) {
  signal?.throwIfAborted();
  // Spawn directly: the promise-based CLI wrapper buffers the entire stdout.
  const detached = process.platform === 'linux';
  const child = spawn(command, args, {
    windowsHide: true, detached, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = manageWorker(child, detached);
  const output = new PassThrough({ highWaterMark: 1 << 20 });
  let stderrTail = '';
  child.stderr.on('data', chunk => {
    stderrTail = (stderrTail + chunk.toString()).slice(-400);
  });
  const cancel = () => output.destroy();
  signal?.addEventListener('abort', cancel, { once: true });
  output.once('close', () => {
    signal?.removeEventListener('abort', cancel);
    stop();
  });
  child.once('error', error => output.destroy(error));
  child.stderr.once('error', error => output.destroy(error));
  pipeline(child.stdout, output, stop);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      output.destroy(new Error('Audio stream timed out before first byte.'));
    }, timeoutMs);
    function finish(error) {
      clearTimeout(timer);
      output.off('readable', finish);
      output.off('error', finish);
      output.off('close', finish);
      if (error || !output.readableLength || output.destroyed) {
        output.destroy();
        reject(error || signal?.reason || new Error(stderrTail.trim() || 'Audio stream ended before producing data.'));
      } else {
        resolve(output);
      }
    }
    output.once('readable', finish);
    output.once('error', finish);
    output.once('close', finish);
  });
}

async function shutdownMusicResources() {
  for (const queue of sessions.keys()) releasePlayback(queue);
  const pending = [...workers.values()];
  for (const worker of pending) worker.stop();
  if (!pending.length) return;
  let timeout;
  try {
    await Promise.race([
      Promise.all(pending.map(worker => worker.closed)),
      new Promise(resolve => { timeout = setTimeout(resolve, 1_100); }),
    ]);
    if (workers.size) console.warn('[Music cleanup] Still waiting for PIDs:', [...workers.keys()].map(child => child.pid));
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  beginPlayback, manageWorker, openMusicStream, registerMusicCleanup, shutdownMusicResources, trackTranscoder,
};
