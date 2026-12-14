import { shade } from "./appearance";

type Ctx = CanvasRenderingContext2D;
type View = "front" | "side";

// Normalized silhouettes are shared by the two cameras. Only projection changes;
// dye, outline, silhouette landmarks and accessory materials cannot drift apart.
function shape(x: Ctx, path: string, color: string, width = 0.07) {
  const p = new Path2D(path);
  x.fillStyle = color;
  x.strokeStyle = shade(color, -55);
  x.lineWidth = width;
  x.lineJoin = "round";
  x.fill(p);
  x.stroke(p);
}

export function hairShape(x: Ctx, kind: string, color: string, view: View) {
  x.save();
  // The side projection keeps the crown narrow enough to leave the ear legible.
  if (view === "side") x.scale(0.9, 1);
  const paths: Record<string, string> = {
    quiff: "M-.9 .25 Q-.8 -.3 -.35 -.35 Q.6 -.85 1 -.5 Q1.1 -.15 .5 .15 L.85 .45 Q0 .15 -.9 .25Z",
    bristles: "M-.9 .25 L-.85 -.02 L-.65 .08 L-.5 -.15 L-.3 .04 L-.1 -.24 L.1 .03 L.3 -.2 L.5 .05 L.7 -.1 L.9 .28Z",
    split: "M-.85 .3 L-.7 -.65 L-.5 -.15 L-.35 -.8 L-.18 .3 L.18 .3 L.35 -.8 L.5 -.15 L.7 -.65 L.85 .3Z",
    slick: "M-1 .4 Q-1 -.2 -.4 -.3 Q.5 -.38 1 .14 L.85 .35 Q0 .05 -1 .4Z",
    sweep: "M-.95 .3 Q-.9 -.5 .3 -.3 L1 .15 L.6 .28 L-.55 .9 L-.35 .2Z",
    mohawk: "M-.5 .25 L-.48 -.28 L-.3 -.12 L-.22 -.85 L-.08 -.45 L.08 -.98 L.22 -.45 L.4 -.7 L.5 .25Z",
    spikes: "M-1 .3 L-1.1 -.35 L-.6 .02 L-.5 -.65 L-.15 -.1 L.15 -.78 L.42 -.1 L.9 -.5 L1 .3Z",
  };
  if (paths[kind]) shape(x, paths[kind], color);
  if (kind === "topknot") {
    shape(x, "M-.28 .25 L-.35 -.05 C-.8 -.85 .75 -.85 .35 -.05 L.28 .25Z", color);
    x.fillStyle = "#bd975b";
    x.fillRect(-.3, -.02, .6, .12);
  }
  if (kind === "dreads") {
    // Five broad locks survive downsampling; fine strands would become noise.
    for (let i = 0; i < 5; i++) {
      x.save();
      x.translate(-.8 + i * .4, 0);
      x.rotate((i - 2) * -.17);
      shape(x, "M-.17 .15 Q-.3 -.4 0 -.4 Q.2 -.3 .18 .25 L.12 1.1 Q0 1.3 -.16 1.05Z", color);
      x.fillStyle = "#bd975b";
      x.fillRect(-.14, .78, .28, .12);
      x.restore();
    }
  }
  if (kind !== "none") {
    x.strokeStyle = shade(color, 32);
    x.lineWidth = .045;
    x.beginPath();
    x.moveTo(-.25, .05);
    x.quadraticCurveTo(0, -.12, .28, .05);
    x.stroke();
  }
  x.restore();
}

export function beardShape(x: Ctx, kind: string, color: string, view: View): boolean {
  if (!["fork", "tuft", "chops"].includes(kind)) return false;
  x.save();
  if (view === "side") x.scale(.8, 1);
  if (kind === "fork") shape(x, "M-.65 0 Q0 .2 .65 0 L.5 .95 L.12 .55 L0 .35 L-.12 .55 L-.5 .95Z", color);
  if (kind === "tuft") shape(x, "M-.35 0 Q0 .17 .35 0 L.2 .6 L0 .85 L-.2 .6Z", color);
  if (kind === "chops") {
    shape(x, "M-.95 -.75 L-.65 -.65 L-.45 .4 L-.9 .15Z", color);
    if (view === "front") shape(x, "M.95 -.75 L.65 -.65 L.45 .4 L.9 .15Z", color);
  }
  x.restore();
  return true;
}

export function lensShape(x: Ctx, kind: string) {
  if (kind === "none") return;
  const lens = kind === "welding" ? "#708d58" : kind === "visor" ? "#bc9251" : "#7fc7cc";
  if (kind === "patch") {
    shape(x, "M-1 -.6 L.85 -.5 L.7 .5 Q0 1 -1 .35Z", "#302b28", .15);
  } else if (kind === "shades" || kind === "visor") {
    shape(x, "M-1 -.6 L1 -.6 L.8 .55 L-.85 .55Z", kind === "shades" ? "#191a1e" : lens, .14);
  } else {
    x.beginPath();
    x.arc(0, 0, .85, 0, Math.PI * 2);
    x.fillStyle = kind === "round" ? "rgba(190,216,220,.15)" : lens;
    x.fill();
    x.strokeStyle = kind === "round" ? "#bd975b" : "#302c29";
    x.lineWidth = kind === "round" ? .12 : .25;
    x.stroke();
  }
  if (kind !== "patch") {
    x.strokeStyle = "rgba(255,255,255,.5)";
    x.lineWidth = .12;
    x.beginPath(); x.moveTo(-.5, .2); x.lineTo(.05, -.4); x.stroke();
  }
}
