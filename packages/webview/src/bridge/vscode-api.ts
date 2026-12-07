import type { HostToWebviewMessage, WebviewToHostMessage } from '@codegraph/shared';

interface VsCodeApi {
  postMessage(msg: WebviewToHostMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | null = null;

function getApi(): VsCodeApi {
  if (!api) {
    if (typeof acquireVsCodeApi === 'function') {
      api = acquireVsCodeApi();
    } else {
      // Fallback for standalone browser dev
      api = {
        postMessage: (m) => console.log('[CodeGraph mock postMessage]', m),
        getState: () => null,
        setState: () => {},
      };
    }
  }
  return api;
}

export function postToHost(msg: WebviewToHostMessage): void {
  getApi().postMessage(msg);
}

export function subscribeHostMessages(handler: (msg: HostToWebviewMessage) => void): () => void {
  const listener = (event: MessageEvent<HostToWebviewMessage>) => {
    if (event.data && typeof event.data === 'object' && 'type' in event.data) {
      handler(event.data);
    }
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
