import { renderScene, type RenderedScene, type StressScene } from "@qavpe/pilot";

/**
 * Render a stress scene and apply its capture degradations in a fixed order:
 * blur, then JPEG re-encode. Geometry is unchanged by either step, so the
 * render-time annotations remain the ground truth.
 */
export async function renderStressScene(scene: StressScene): Promise<{ canvas: HTMLCanvasElement; rendered: RenderedScene }> {
  const clean = document.createElement("canvas");
  clean.width = scene.width;
  clean.height = scene.height;
  const ctx = clean.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("2D context unavailable");
  const rendered = renderScene(ctx, scene);

  let canvas = clean;
  if (scene.factors.blurPx > 0) {
    const blurred = document.createElement("canvas");
    blurred.width = scene.width;
    blurred.height = scene.height;
    const bctx = blurred.getContext("2d", { alpha: false });
    if (!bctx) throw new Error("2D context unavailable");
    // Fill first so edge pixels blur against the backdrop, not transparency.
    bctx.fillStyle = scene.background;
    bctx.fillRect(0, 0, scene.width, scene.height);
    bctx.filter = `blur(${scene.factors.blurPx}px)`;
    bctx.drawImage(canvas, 0, 0);
    canvas = blurred;
  }
  if (scene.factors.jpegQuality !== null) {
    const quality = scene.factors.jpegQuality;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("JPEG encode failed"))), "image/jpeg", quality),
    );
    const bitmap = await createImageBitmap(blob);
    const decoded = document.createElement("canvas");
    decoded.width = scene.width;
    decoded.height = scene.height;
    const dctx = decoded.getContext("2d", { alpha: false });
    if (!dctx) throw new Error("2D context unavailable");
    dctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    canvas = decoded;
  }
  return { canvas, rendered };
}
