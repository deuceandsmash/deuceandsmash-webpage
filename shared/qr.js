// QR codes drawn as SVG (vendored qrcode-generator 2.0.4, MIT, Kazuhiko Arase: shared/qrcode.mjs).
import qrcode from './qrcode.mjs';

export function qrSvg(text, { size = 200, fg = '#0E0E2C', bg = '#FFFFFF', margin = 2, label = 'QR code' } = {}) {
  const q = qrcode(0, 'M');
  q.addData(String(text));
  q.make();
  const n = q.getModuleCount(), N = n + margin * 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + margin},${y + margin}h1v1h-1z`;
  return `<svg viewBox="0 0 ${N} ${N}" width="${size}" height="${size}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${N}" height="${N}" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
}
