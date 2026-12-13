import { OfficeError } from './office-archive.js';
import { renderOffice, type OfficePrint } from './office-layout.js';

type Response = OfficePrint | { readonly type: 'error'; readonly code: OfficeError['code'] };

declare const self: {
  onmessage: (event: MessageEvent<{ bytes: ArrayBuffer; maxPages: number }>) => void;
  postMessage: (result: Response) => void;
};

self.onmessage = ({ data }) => {
  try {
    self.postMessage(renderOffice(new Uint8Array(data.bytes), data.maxPages));
  } catch (error) {
    self.postMessage({
      type: 'error',
      code: error instanceof OfficeError ? error.code : 'CORRUPT',
    });
  }
};
