export const privateResponseHeaders = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
};

/** Both adapters serve the same restrictions for each of the public browser apps. */
export function appCsp(host: string, app: 'owner' | 'viewer'): string {
  const websocket = `ws://${host} wss://${host}`;
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    ...(app === 'owner'
      ? [
          "img-src 'self' blob: data:",
          "worker-src 'self' blob:",
          `connect-src 'self' ${websocket} blob:`,
          "font-src 'self'",
          "manifest-src 'self'",
        ]
      : ["img-src blob: 'self'", `connect-src 'self' ${websocket}`, "font-src 'self'"]),
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
