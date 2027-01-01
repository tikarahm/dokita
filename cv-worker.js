// Dokita: finds a document's four corners with OpenCV, off the main thread so the screen stays responsive.
const CV_URL = 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js';
let loadErr = null;
try { importScripts(CV_URL); } catch (e) { loadErr = e; }
const t0 = Date.now();
function ready() {
  return new Promise((res, rej) => {
    const poll = () => {
      if (loadErr) return rej(loadErr);
      // Resolve with a wrapper: the OpenCV module is "thenable" and would loop forever if resolved directly.
      if (self.cv && self.cv.Mat) return res({ cv: self.cv });
      if (Date.now() - t0 > 80000) return rej(new Error('cv init'));
      setTimeout(poll, 100);
    };
    poll();
  });
}
function order(pts) {
  const bySum = [...pts].sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
  const byDiff = [...pts].sort((a, b) => (a[1] - a[0]) - (b[1] - b[0]));
  return [bySum[0], byDiff[0], bySum[3], byDiff[3]];
}
self.addEventListener('message', async e => {
  const { id, w, h, buf } = e.data || {};
  if (!id) return;
  try {
    const { cv } = await ready();
    const src = cv.matFromImageData({ data: new Uint8ClampedArray(buf), width: w, height: h });
    const gray = new cv.Mat(), edges = new cv.Mat(), contours = new cv.MatVector(), hier = new cv.Mat();
    let best = null, bestArea = 0;
    try {
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
      cv.Canny(gray, edges, 50, 150);
      const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      cv.dilate(edges, edges, k); k.delete();
      cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      const minArea = w * h * 0.15;
      for (let i = 0; i < contours.size(); i++) {
        const cnt = contours.get(i), area = cv.contourArea(cnt);
        if (area > minArea && area > bestArea) {
          const ap = new cv.Mat();
          cv.approxPolyDP(cnt, ap, 0.02 * cv.arcLength(cnt, true), true);
          if (ap.rows === 4 && cv.isContourConvex(ap)) {
            const pts = []; for (let j = 0; j < 4; j++) pts.push([ap.data32S[j * 2], ap.data32S[j * 2 + 1]]);
            best = order(pts); bestArea = area;
          }
          ap.delete();
        }
        cnt.delete();
      }
    } finally { src.delete(); gray.delete(); edges.delete(); contours.delete(); hier.delete(); }
    self.postMessage({ id, corners: best });
  } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
});
