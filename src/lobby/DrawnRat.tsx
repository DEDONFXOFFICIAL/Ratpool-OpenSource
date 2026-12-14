import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { CanvasTexture, LinearFilter, Mesh, SRGBColorSpace } from "three";
import { drawFront, frontBounds, frontReady, preloadFrontRat } from "@/arena/frontRat";
import type { CharacterTraits } from "@/state/types";

/**
 * The player's drawn rat standing on the lobby turntable, facing the screen
 * with its arms at its sides (owner, 2026-09-28), painted into a canvas every
 * frame (breathing, a slow sway) and shown on a card that always faces the
 * camera. Tap it and it hops.
 */
export function DrawnRat({ traits, height = 2.9, reduced = false }: { traits: CharacterTraits; height?: number; reduced?: boolean }) {
  const [ready, setReady] = useState(frontReady);
  useEffect(() => {
    let on = true;
    void preloadFrontRat().then(() => { if (on) setReady(true); });
    return () => { on = false; };
  }, []);
  const art = useMemo(() => {
    if (!ready) return null;
    const b = frontBounds();
    const pad = 24; // canvas px of room for the sway and the breath
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(b.w + pad * 2);
    canvas.height = Math.ceil(b.h + pad * 2);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.minFilter = LinearFilter;
    texture.generateMipmaps = false;
    return { b, pad, canvas, texture };
  }, [ready]);
  useEffect(() => () => art?.texture.dispose(), [art]);
  const card = useRef<Mesh>(null);
  const hop = useRef(-1);
  const { camera } = useThree();
  useFrame((state, delta) => {
    if (!art || !card.current) return;
    const t = state.clock.elapsedTime;
    const ctx = art.canvas.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, art.canvas.width, art.canvas.height);
    ctx.setTransform(1, 0, 0, 1, art.pad - art.b.x, art.pad - art.b.y);
    drawFront(ctx, traits, reduced ? {} : { breathe: Math.sin(t * 1.6), sway: Math.sin(t * 0.45) });
    art.texture.needsUpdate = true;
    const h = height, w = h * art.canvas.width / art.canvas.height;
    card.current.scale.set(w, h, 1);
    let lift = 0;
    if (hop.current >= 0) {
      hop.current += delta;
      const p = hop.current / 0.45;
      lift = p < 1 ? Math.sin(Math.PI * p) * 0.35 : 0;
      if (p >= 1) hop.current = -1;
    }
    // feet on the plate: the canvas has `pad` px of room under them
    card.current.position.y = h / 2 - h * art.pad / art.canvas.height + lift;
    card.current.rotation.y = Math.atan2(camera.position.x - card.current.position.x, camera.position.z);
  });
  if (!art) return null;
  return <mesh ref={card} onClick={e => { e.stopPropagation(); if (!reduced && hop.current < 0) hop.current = 0; }}>
    <planeGeometry args={[1, 1]} />
    <meshBasicMaterial map={art.texture} transparent alphaTest={0.02} toneMapped={false} />
  </mesh>;
}
