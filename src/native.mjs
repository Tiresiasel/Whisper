import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
const retryDelays = [250, 1000, 4000];
export class Native {
  constructor(executable, onEvent = () => {}) {
    this.pending = new Map();
    this.executable = executable;
    this.onEvent = onEvent;
    this.retries = 0;
    this.connect();
  }
  connect() {
    if (this.closed || (this.process && !this.dead)) return;
    clearTimeout(this.retryTimer);
    const restarting = !!this.process;
    const started = performance.now();
    const child = spawn(this.executable, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.process = child;
    this.dead = false;
    if (restarting) child.once('spawn', () => {
      if (child === this.process && !this.dead && !this.closed) this.onEvent({ event: 'reconnected' });
    });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      if (child !== this.process || this.dead || this.closed) return;
      try {
        const data = JSON.parse(line);
        if (data.event) {
          this.onEvent(data);
          return;
        }
        const entry = this.pending.get(data.id);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(data.id);
          entry.resolve(data.result);
        }
      } catch {}
    });
    const fail = () => {
      if (child !== this.process || this.dead) return;
      this.dead = true;
      lines.close();
      // Never replay a previous gesture, paste or screen request on a new helper.
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(Error('macOS 集成未运行。'));
      }
      this.pending.clear();
      if (this.closed) return;
      if (performance.now() - started >= 60000) this.retries = 0;
      if (this.retries < retryDelays.length) {
        this.retryTimer = setTimeout(() => this.connect(), retryDelays[this.retries++]);
        this.retryTimer.unref();
      }
      this.onEvent({ event: 'disconnected' });
    };
    child.stdin.on('error', fail);
    child.on('error', fail);
    child.on('exit', fail);
  }
  request(command, payload = {}) {
    if (this.dead || this.closed) return Promise.reject(Error('macOS 集成未运行。'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error('macOS 集成超时。'));
      }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      this.process.stdin.write(JSON.stringify({ id, command, ...payload }) + '\n', (error) => {
        if (error) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }
  close() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    this.process.stdin.end();
  }
}
