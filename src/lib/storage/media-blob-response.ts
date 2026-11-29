/** Serve private media with the byte ranges used by native audio/video controls. */
export function mediaBlobResponse(data: Blob, range: string | null, headers: Headers) {
  headers.set('Accept-Ranges', 'bytes');
  if (!range) {
    headers.set('Content-Length', String(data.size));
    return new Response(data, { headers });
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0, data.size - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(Number(match[2]), data.size - 1) : data.size - 1;
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end || start >= data.size) {
    headers.set('Content-Range', `bytes */${data.size}`);
    return new Response(null, { status: 416, headers });
  }

  headers.set('Content-Range', `bytes ${start}-${end}/${data.size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(data.slice(start, end + 1), { status: 206, headers });
}
