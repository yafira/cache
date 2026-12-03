// fetches a remote image server-side so pasted image links can land on the
// board as real images (most hosts don't allow cross-origin fetches)
const MAX_BYTES = 15 * 1024 * 1024;

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const rawUrl = searchParams.get("url");

  let parsed;
  try {
    parsed = new URL(rawUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("bad protocol");
  } catch {
    return new Response("invalid url", { status: 400 });
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: { "User-Agent": "CacheBot/1.0 (+https://cachecraft.io)" },
      signal: AbortSignal.timeout(10000),
    });
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.startsWith("image/")) {
      return new Response("not an image", { status: 415 });
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return new Response("too big", { status: 413 });
    return new Response(buf, {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" },
    });
  } catch {
    return new Response("fetch failed", { status: 502 });
  }
}
