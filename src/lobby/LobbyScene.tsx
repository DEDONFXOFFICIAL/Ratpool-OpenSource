import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type ComponentProps } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { ContactShadows } from "./ContactShadows";
import { ACESFilmicToneMapping, AdditiveBlending, CanvasTexture, DoubleSide, Group, MathUtils, MeshStandardMaterial } from "three";
import { gsap } from "gsap";
import { LobbyPost } from "./LobbyPost";
import { Warehouse } from "./Warehouse";
import { canUseWebGL, ManagedCanvas } from "@/ui/Rat3D";
import { DrawnRat } from "./DrawnRat";
import { RatPortrait } from "@/ui/RatPortrait";
import { useSettings } from "@/state/settings";
import type { CharacterTraits } from "@/state/types";

export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return reduced;
}
class SceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
export function LobbyScene({ traits, figure }: { traits?: CharacterTraits; figure: Partial<ComponentProps<typeof RatPortrait>> }) {
  const { quality } = useSettings();
  const reduced = useReducedMotion();
  const [degraded, setDegraded] = useState(false);
  const low = quality === "low" || degraded;
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  const fallback = <div className="lobby-portrait">{traits && <RatPortrait {...figure} traits={traits} width={280} animated={!reduced} />}</div>;
  // No picture behind the scene: the old sewer backdrop showed for a moment
  // before the warehouse loaded (owner, 2026-09-28). The ground is the
  // warehouse's own fog colour, so the room simply comes up out of it.
  return <div className="lobby-scene">
    {canUseWebGL() ? <SceneBoundary fallback={fallback}>
      <ManagedCanvas owner="hub" resize={{ offsetSize: true }} dpr={low ? 1 : [1, 1.75]} frameloop={visible ? "always" : "never"}
        gl={{ antialias: false, alpha: true, toneMapping: ACESFilmicToneMapping }} camera={{ position: [0, 2.5, 8], fov: 38, near: 0.1, far: 60 }}>
        <fog attach="fog" args={["#111713", 16, 42]} />
        <hemisphereLight args={["#b6d2cd", "#51402c", .45]} />
        <directionalLight position={[-3, 6, 5]} color="#fff0cf" intensity={1.1} />
        <directionalLight position={[3, 4, -4]} color="#ffc68a" intensity={1.2} />
        <Suspense fallback={null}><Room traits={traits} low={low} degraded={degraded} reduced={reduced} onDegrade={() => setDegraded(true)} /></Suspense>
      </ManagedCanvas>
    </SceneBoundary> : fallback}
  </div>;
}
function Room({ traits, low, degraded, reduced, onDegrade }: { traits?: CharacterTraits; low: boolean; degraded: boolean; reduced: boolean; onDegrade: () => void }) {
  const { camera, viewport, gl, pointer } = useThree();
  const plate = useRef<Group>(null);
  const dust = useRef<Group>(null);
  const motion = useRef({ id: -1, x: 0, time: 0, last: performance.now(), angle: -0.35, velocity: 0, elapsed: 0 });
  const ring = useRef<MeshStandardMaterial>(null);
  const intro = useMemo(() => ({ value: reduced ? 1 : 0 }), [reduced]);
  const sample = useRef({ seconds: 0, frames: 0, done: false, skip: true });
  useEffect(() => {
    const tween = reduced ? null : gsap.to(intro, { value: 1, duration: 1.2, ease: "power2.out" });
    gl.domElement.closest(".lobby")?.dispatchEvent(new Event("lobby-intro"));
    // Up out of the fog it stood in while loading, rather than switched on.
    gl.domElement.closest(".lobby-scene")?.classList.add("is-lit");
    const visibility = () => {
      sample.current.skip = true;
      if (document.hidden) tween?.pause(); else tween?.resume();
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => { tween?.kill(); document.removeEventListener("visibilitychange", visibility); };
  }, [gl, intro, reduced]);
  const radial = useMemo(() => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(0,0,0,.8)"); gradient.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64);
    return new CanvasTexture(canvas);
  }, []);
  const particles = useMemo(() => {
    const points = new Float32Array((low ? 28 : 100) * 3);
    for (let i = 0; i < points.length / 3; i++) {
      points[i * 3] = Math.sin(i * 127.1) * 1.45;
      points[i * 3 + 1] = .3 + (Math.sin(i * 73.7) * .5 + .5) * 3.8;
      points[i * 3 + 2] = Math.cos(i * 49.1) * 1.45;
    }
    return points;
  }, [low]);
  useEffect(() => () => { radial.dispose(); }, [radial]);
  useEffect(() => {
    const canvas = gl.domElement, m = motion.current;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || m.id !== -1) return;
      m.id = e.pointerId; m.x = e.clientX; m.time = m.last = performance.now(); m.velocity = 0;
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (m.id !== e.pointerId) return;
      const now = performance.now(), dx = (e.clientX - m.x) / Math.max(1, canvas.getBoundingClientRect().width) * Math.PI * 2;
      m.angle += dx; m.velocity = MathUtils.clamp(dx / Math.max(.008, (now - m.time) / 1000), -5, 5);
      m.x = e.clientX; m.time = m.last = now;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== m.id) return;
      if (performance.now() - m.time > 100 || e.type !== "pointerup") m.velocity = 0;
      m.id = -1; m.last = performance.now();
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up); canvas.addEventListener("lostpointercapture", up);
    return () => {
      canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up); canvas.removeEventListener("pointercancel", up); canvas.removeEventListener("lostpointercapture", up);
    };
  }, [gl]);
  // A fixed vertical span and aspect-derived horizontal offset keep the full turntable in the left third.
  const x = -2 * Math.tan(38 * Math.PI / 360) * Math.hypot(8, 2.5 - 1.35) * viewport.aspect * .255;
  useFrame((_, delta) => {
    const m = motion.current, dt = Math.min(delta, .05);
    const fps = sample.current;
    if (fps.skip) fps.skip = false;
    else if (!fps.done && !document.hidden) {
      fps.seconds += delta; fps.frames++;
      if (fps.seconds >= 3) { fps.done = true; if (fps.frames / fps.seconds < 28) onDegrade(); }
    }
    if (ring.current) ring.current.emissiveIntensity = 1.65 + (reduced ? 0 : Math.sin(m.elapsed * 1.4) * .25);
    if (m.id === -1) {
      if (!reduced) m.angle += m.velocity * dt;
      m.velocity *= Math.exp(-4 * dt);
      if (!reduced && performance.now() - m.last > 4000) {
        const target = m.angle + Math.atan2(Math.sin(-.35 - m.angle), Math.cos(-.35 - m.angle));
        m.angle = MathUtils.damp(m.angle, target, 2, dt);
      }
    }
    if (plate.current) plate.current.rotation.y = m.angle;
    if (!reduced) m.elapsed += dt;
    if (dust.current) { dust.current.position.y = Math.sin(m.elapsed * .15) * .2; dust.current.rotation.y = m.elapsed * .012; }
    camera.position.x = MathUtils.damp(camera.position.x, reduced ? 0 : pointer.x * .045 + Math.sin(m.elapsed * .23) * .025, 2, dt);
    camera.position.y = 2.5 + (1 - intro.value) * .45 + (reduced ? 0 : pointer.y * .035 + Math.sin(m.elapsed * .31) * .018);
    camera.position.z = 8 + (1 - intro.value) * 1.3;
    camera.lookAt(0, 1.35, 0);
    camera.updateMatrixWorld();
  }, -2);
  return <>
    <Warehouse x={x} high={!low} particles={!degraded} reduced={reduced} intro={intro} />
    <group position={[x, .1, 0]}>
      <group ref={plate}>
        <mesh position={[0, -.1, 0]}><cylinderGeometry args={[1.48, 1.52, .2, 64]} /><meshStandardMaterial color="#303631" metalness={.6} roughness={.48} /></mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -.015, 0]}><torusGeometry args={[1.455, .025, 8, 80]} /><meshStandardMaterial ref={ring} color="#f1c75b" emissive="#f1c75b" emissiveIntensity={1.7} metalness={.6} roughness={.3} /></mesh>
      </group>
      {traits && <DrawnRat traits={traits} reduced={reduced} />}
      {low ? <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, .005, 0]}><planeGeometry args={[2.6, 2.6]} /><meshBasicMaterial map={radial} transparent depthWrite={false} /></mesh> : <ContactShadows position={[0, .005, 0]} opacity={.65} scale={3.5} blur={2.6} far={3.5} resolution={256} />}
      <mesh position={[0, 1.8, 0]}><coneGeometry args={[1.9, 3.6, 32, 1, true]} /><meshBasicMaterial color="#efdaa0" transparent opacity={.025} blending={AdditiveBlending} depthWrite={false} side={DoubleSide} /></mesh>
    </group>
    {!degraded && !reduced && <group ref={dust} position={[x, 0, 0]}><points><bufferGeometry><bufferAttribute attach="attributes-position" args={[particles, 3]} /></bufferGeometry><pointsMaterial color="#e9d6a4" size={.018} transparent opacity={.48} blending={AdditiveBlending} depthWrite={false} /></points></group>}
    {!low && <LobbyPost />}
  </>;
}
