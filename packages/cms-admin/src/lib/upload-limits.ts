/**
 * Largest request body the proxy passes on. Next buffers the body for proxy.ts and, past its limit
 * (10 MB by default), hands the route a CUT body — an upload then fails as "Failed to parse body as
 * FormData" (Upmetrics 946c625b). One value, read by next.config.ts and by the upload route.
 */
export const MAX_REQUEST_BODY_MB = 100;
export const MAX_REQUEST_BODY_BYTES = MAX_REQUEST_BODY_MB * 1024 * 1024;
