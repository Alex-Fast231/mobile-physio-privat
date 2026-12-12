// Mobile Physio Privat – Unterschriftsfeld (Finger/Stift/Maus) auf einem Canvas.

export function unterschriftFeld(container) {
  const canvas = document.createElement("canvas");
  canvas.className = "sig-canvas";
  container.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let inhalt = false;
  let zeichnet = false;
  let letzter = null;

  function groesse() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // Inhalt geht beim Größenwechsel verloren – nur am Anfang bzw. wenn leer
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = "#0b1f4d";
    inhalt = false;
  }

  function punkt(ev) {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  canvas.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    zeichnet = true;
    letzter = punkt(ev);
    ctx.beginPath();
    ctx.arc(letzter.x, letzter.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
    inhalt = true;
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!zeichnet) return;
    ev.preventDefault();
    const pts = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
    for (const e of pts.length ? pts : [ev]) {
      const p = punkt(e);
      ctx.beginPath();
      ctx.moveTo(letzter.x, letzter.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      letzter = p;
    }
    inhalt = true;
  });
  const ende = () => { zeichnet = false; letzter = null; };
  canvas.addEventListener("pointerup", ende);
  canvas.addEventListener("pointercancel", ende);

  window.addEventListener("resize", () => { if (!inhalt) groesse(); });
  requestAnimationFrame(groesse);

  return {
    leeren() { ctx.clearRect(0, 0, canvas.width, canvas.height); inhalt = false; },
    hatInhalt() { return inhalt; },
    // Als PNG auf den genutzten Bereich zugeschnitten
    bild() {
      const w = canvas.width, h = canvas.height;
      const d = ctx.getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) return canvas.toDataURL("image/png");
      const rand = 8;
      x0 = Math.max(0, x0 - rand); y0 = Math.max(0, y0 - rand);
      x1 = Math.min(w - 1, x1 + rand); y1 = Math.min(h - 1, y1 + rand);
      const c = document.createElement("canvas");
      c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
      c.getContext("2d").drawImage(canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    },
  };
}
