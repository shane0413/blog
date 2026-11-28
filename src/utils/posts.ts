/** Rough reading time in minutes (Chinese ~400 chars/min, latin ~200 wpm). */
export function readingTime(body: string | undefined): number {
  if (!body) return 1;
  const text = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  const chinese = (text.match(/[一-鿿]/g) || []).length;
  const words = text
    .replace(/[一-鿿]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(chinese / 400 + words / 200));
}
