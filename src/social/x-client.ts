import crypto from "node:crypto";

let pausedUntil = 0;
export class XMediaUploadError extends Error {}
export class XPostRejectedError extends Error {}
export function isXTemporarilyPaused(): boolean { return Date.now() < pausedUntil; }

export function isXConfigured(): boolean {
  return Boolean(
    process.env.X_API_KEY?.trim() &&
      process.env.X_API_SECRET?.trim() &&
      process.env.X_ACCESS_TOKEN?.trim() &&
      process.env.X_ACCESS_TOKEN_SECRET?.trim()
  );
}

function pctEncode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function oauthHeader(method: string, url: string): string {
  const key = process.env.X_API_KEY!.trim();
  const secret = process.env.X_API_SECRET!.trim();
  const token = process.env.X_ACCESS_TOKEN!.trim();
  const tokenSecret = process.env.X_ACCESS_TOKEN_SECRET!.trim();

  const oauth = {
    oauth_consumer_key: key,
    oauth_nonce: crypto.randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: token,
    oauth_version: "1.0",
  };

  const params = Object.entries(oauth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${pctEncode(k)}=${pctEncode(v)}`)
    .join("&");

  const base = `${method.toUpperCase()}&${pctEncode(url)}&${pctEncode(params)}`;
  const signingKey = `${pctEncode(secret)}&${pctEncode(tokenSecret)}`;
  const signature = crypto.createHmac("sha1", signingKey).update(base).digest("base64");

  const header =
    "OAuth " +
    Object.entries({ ...oauth, oauth_signature: signature })
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${pctEncode(k)}="${pctEncode(v)}"`)
      .join(", ");

  return header;
}

/** Post a tweet (max 280 chars). Returns tweet id or null. */
export async function postTweet(text: string, image?: Buffer | Buffer[], options?: { requireAllMedia?: boolean; throwOnReject?: boolean; replyTo?: string }): Promise<string | null> {
  if (!isXConfigured()) {
    console.warn("[x] Credentials missing — skipping post");
    return null;
  }

  const body = text.trim().slice(0, 280);
  const images = image ? (Array.isArray(image) ? image : [image]) : [];
  const mediaIds: string[] = [];
  for (const item of images.slice(0, 4)) {
    if (item.length > 5_000_000) continue;
    try {
      const uploadUrl = "https://api.x.com/2/media/upload";
      const upload = await fetch(uploadUrl, { method: "POST", headers: { Authorization: oauthHeader("POST", uploadUrl), "Content-Type": "application/json" }, body: JSON.stringify({ media: item.toString("base64"), media_category: "tweet_image", media_type: "image/png" }), signal: AbortSignal.timeout(8000) });
      if (upload.ok) { const id = ((await upload.json()) as { data?: { id?: string } }).data?.id; if (id) mediaIds.push(id); }
      else { if (upload.status === 402 || upload.status === 429) pausedUntil = Date.now() + 60 * 60_000; console.error("[x] Image upload failed:", upload.status); }
    } catch (error) { console.error("[x] Image upload failed:", error instanceof Error ? error.message : "unknown error"); }
  }
  if (options?.requireAllMedia && (images.length === 0 || images.length > 4 || mediaIds.length !== images.length)) throw new XMediaUploadError("Could not upload every image; no post was created.");
  const url = "https://api.twitter.com/2/tweets";

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: oauthHeader("POST", url),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: body, ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}), ...(options?.replyTo ? { reply: { in_reply_to_tweet_id: options.replyTo } } : {}) }),
  });

  if (!res.ok) {
    if (res.status === 402 || res.status === 429) pausedUntil = Date.now() + 60 * 60_000;
    const err = await res.text().catch(() => "");
    console.error("[x] Post failed:", res.status, err);
    if (options?.throwOnReject && [400, 401, 402, 403, 429].includes(res.status)) throw new XPostRejectedError(`X rejected the post (${res.status})`);
    return null;
  }

  const data = (await res.json()) as { data?: { id?: string } };
  const id = data.data?.id ?? null;
  console.log("[x] Posted", id ?? "(no id)");
  return id;
}
