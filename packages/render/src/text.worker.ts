import { prepareText, type TextLayout } from './text-layout.js';

declare const self: {
  onmessage: (event: MessageEvent<{ bytes: ArrayBuffer; maxPages: number }>) => void;
  postMessage: (result: TextLayout) => void;
};

self.onmessage = ({ data }) => {
  self.postMessage(prepareText(new Uint8Array(data.bytes), data.maxPages));
};
