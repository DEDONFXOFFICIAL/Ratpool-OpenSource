export function shade(hex: string, amt: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, "$1$1") : h, 16);
  let r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r + amt)));
  g = Math.max(0, Math.min(255, Math.round(g + amt)));
  b = Math.max(0, Math.min(255, Math.round(b + amt)));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

// Saved traits retain their values; both camera views resolve the same materials.
export const RAT_SKIN = '#d79c92';
export function vestFaces(outfit: string | undefined): { face: string; shadow: string } {
  const o = outfit === 'olive' ? '#4a4a2e' : outfit || '#4a4a2e';
  return o === '#4a4a2e' ? { face: '#e9e0cb', shadow: '#cfc3a8' }
    : { face: shade(o, 26), shadow: shade(o, -26) };
}
