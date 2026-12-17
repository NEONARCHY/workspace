/** Only an explicit HTTP(S) link may leave the sandbox for the user's browser. */
export function validatedWebLink(candidate: unknown): string | undefined {
  if (typeof candidate !== "string" || !candidate || candidate.length > 8192
    || Array.from(candidate).some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)) return undefined;
  try {
    const url = new URL(candidate);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname
      || url.username || url.password) return undefined;
    return candidate;
  } catch { return undefined; }
}
