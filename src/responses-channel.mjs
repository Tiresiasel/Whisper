import WebSocket from 'ws';
import { refineWithAPI, responseBody, responseText, openAIError } from './intelligence.mjs';

export const responsesSocket = 'wss://api.openai.com/v1/responses';
// Open a transport during dictation. No user data and no generation are sent until submit().
// Once response.create is sent, never retry over HTTP, even if the network drops.
export function prepareText(key, { Socket = WebSocket, http = refineWithAPI } = {}) {
  let used = false,
    closed = false,
    socket,
    pending;
  const timer = setTimeout(close, 580000);
  timer.unref?.();
  function close() {
    if (closed) return;
    clearTimeout(timer);
    closed = true;
    if (socket?.readyState === 1) socket.close();
    else if (socket?.readyState === 0) socket.terminate();
    pending?.(Error('The text connection closed. Retry from History.'));
  }
  try {
    socket = new Socket(responsesSocket, {
      headers: { Authorization: 'Bearer ' + key },
      followRedirects: false,
      handshakeTimeout: 8000,
      maxPayload: 4 * 1024 * 1024,
      perMessageDeflate: false,
    });
    socket.on('error', close);
    socket.on('close', close);
  } catch {
    close();
  }
  async function submit(options) {
    if (used) throw Error('Text request already submitted.');
    used = true;
    const { signal } = options;
    if (signal?.aborted) {
      close();
      signal.throwIfAborted();
    }
    if (closed || socket.readyState !== 1) {
      close();
      return http({ ...options, key });
    }
    const start = performance.now();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => settle(Error('Text processing timed out.')), 90000);
      const abort = () => settle(signal.reason || Error('Cancelled.'));
      function settle(error, result) {
        if (!pending) return;
        pending = null;
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        close();
        if (error) reject(error);
        else resolve({ ...result, transport: 'websocket', elapsedMs: Math.round(performance.now() - start) });
      }
      pending = settle;
      signal?.addEventListener('abort', abort, { once: true });
      socket.on('message', (raw) => {
        if (!pending) return;
        let event;
        try {
          event = JSON.parse(raw.toString());
        } catch {
          return settle(Error('Invalid text response.'));
        }
        if (event.stream_id && event.stream_id !== 'main') return;
        if (event.type === 'error' || event.type === 'response.failed') {
          const detail = event.error || event.response?.error;
          return settle(Error(openAIError(event.status || detail?.status || 400, detail?.code)));
        }
        if (event.type === 'response.incomplete' || event.type === 'response.cancelled')
          return settle(Error('Text response incomplete.'));
        if (event.type !== 'response.completed') return;
        try {
          settle(null, responseText(event.response));
        } catch (error) {
          settle(error);
        }
      });
      try {
        const body = responseBody(options);
        socket.send(
          JSON.stringify({
            ...body,
            type: 'response.create',
            stream_id: 'main',
            input: [{ type: 'message', role: 'user', content: body.input }],
          }),
          (e) => {
            if (e) settle(Error('Text request failed.'));
          },
        );
      } catch (error) {
        settle(error);
      }
    });
  }
  return {
    submit,
    close() {
      used = true;
      close();
    },
  };
}
