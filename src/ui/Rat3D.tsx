import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Canvas, createPortal, useFrame, useThree, type RootState } from "@react-three/fiber";
import { Html, Outlines, useGLTF } from "@react-three/drei";
import { Box3, Color, DataTexture, Group, Mesh, MeshStandardMaterial, MeshToonMaterial, NearestFilter, PerspectiveCamera, RedFormat, SkinnedMesh, Vector3, WebGLRenderer, type WebGLRendererParameters } from "three";
import { useGame } from "@/state/store";
import { useSettings } from "@/state/settings";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import { useLobbyRig } from "@/lobby/useLobbyRig";
import type { CharacterTraits } from "@/state/types";
import { gearKeys } from "@/state/traits";
import { useReducedMotion } from "@/ui/useReducedMotion";

export type RatFocus = "full" | "head" | "torso" | "legs" | "feet";
const focusBands: Record<RatFocus, readonly [number, number]> = {
  full: [0, 1], head: [.78, 1], torso: [.4, .78], legs: [.1, .5], feet: [0, .16],
};

const asset = (name: string) => `${import.meta.env.BASE_URL}assets/rat3d/${name}`;
type GearSlot = "outfit" | "trousers" | "footwear" | "headwear" | "neckwear" | "glasses" | "hairstyle" | "moustache";
const gearSlots: GearSlot[] = ["outfit", "trousers", "footwear", "headwear", "neckwear", "glasses", "hairstyle", "moustache"];
let available: boolean | undefined;
export function canUseWebGL(): boolean {
  if (typeof document === "undefined") return false;
  if (available !== undefined) return available;
  try {
    // Current three.js requires WebGL2; release this temporary probe.
    const gl = document.createElement("canvas").getContext("webgl2");
    available = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch { available = false; }
  return available;
}

// Acquire before creating a renderer; release in DOM layout cleanup before
// Arena's passive effect creates Phaser. Installed r3f delays release by 500ms.
let canvasOwner: symbol | undefined;
const canvasWaiters = new Set<() => void>();
let liveCanvases = 0;
function countCanvas(delta: number) {
  liveCanvases += delta;
  if (import.meta.env.DEV) console.debug("[RatPool] live r3f canvases:", liveCanvases);
}
type ManagedProps = Omit<ComponentProps<typeof Canvas>, "gl" | "onCreated"> & {
  owner: "hub" | "character" | "profile";
  gl?: WebGLRendererParameters & Pick<Partial<WebGLRenderer>, "toneMapping">;
};
export function ManagedCanvas({ owner, ...props }: ManagedProps) {
  const { screen } = useGame();
  // Also excludes outgoing screens if a router later retains them for a fade.
  return screen === owner ? <CanvasLease {...props} /> : null;
}
function CanvasLease({ gl: options, children, frameloop = "always", style, ...props }: Omit<ManagedProps, "owner">) {
  const [lease, setLease] = useState<{ token: symbol; release?: () => void; capture?: (state: RootState) => void; closed: boolean }>();
  const [lost, setLost] = useState(false);
  const [revision, setRevision] = useState(0);
  useLayoutEffect(() => {
    const current: NonNullable<typeof lease> = { token: Symbol("r3f"), closed: false };
    const acquire = () => {
      if (canvasOwner || current.closed) return;
      canvasOwner = current.token;
      setLease(current);
    };
    canvasWaiters.add(acquire);
    acquire();
    return () => {
      current.closed = true;
      canvasWaiters.delete(acquire);
      current.release?.();
      if (canvasOwner === current.token) {
        canvasOwner = undefined;
        canvasWaiters.forEach(wake => wake());
      }
    };
  }, []);
  if (!lease || lease.closed) return null;
  return <Canvas {...props} style={{ ...style, visibility: lost ? "hidden" : style?.visibility }}
    frameloop={lost ? "never" : frameloop}
    gl={canvas => {
      const renderer = new WebGLRenderer({ ...options, canvas });
      if (options?.toneMapping !== undefined) renderer.toneMapping = options.toneMapping;
      const element = renderer.domElement;
      let state: RootState | undefined;
      let released = false;
      const onLost = (event: Event) => {
        event.preventDefault();
        state?.setFrameloop("never");
        element.style.visibility = "hidden";
        setLost(true);
      };
      const onRestored = () => {
        if (released) return;
        element.style.visibility = "";
        setRevision(value => value + 1);
        setLost(false);
        state?.invalidate();
      };
      element.addEventListener("webglcontextlost", onLost);
      element.addEventListener("webglcontextrestored", onRestored);
      countCanvas(1);
      lease.release = () => {
        if (released) return;
        released = true;
        state?.setFrameloop("never");
        if (state) state.internal.active = false;
        element.removeEventListener("webglcontextlost", onLost);
        element.removeEventListener("webglcontextrestored", onRestored);
        renderer.dispose();
        renderer.forceContextLoss();
        countCanvas(-1);
      };
      lease.capture = value => {
        state = value;
        if (released) { state.setFrameloop("never"); state.internal.active = false; }
      };
      return renderer;
    }} onCreated={state => lease.capture?.(state)}>
    <group key={revision}>{children}</group>
  </Canvas>;
}

// Drei's imperative outline material has no disposal. angle=0 borrows the
// cached geometry and cloned skeleton; only the outline material is owned here.
function OwnedOutlines({ mesh, thickness }: { mesh: Mesh; thickness: number }) {
  useLayoutEffect(() => {
    const materials = new Set<Mesh["material"]>();
    mesh.children.filter(child => child.name === "__ratOutline").forEach(child => child.traverse(object => {
      if (object instanceof Mesh) materials.add(object.material);
    }));
    return () => materials.forEach(value => (Array.isArray(value) ? value : [value]).forEach(material => material.dispose()));
  }, [mesh]);
  return <Outlines name="__ratOutline" thickness={thickness} color="#120e0b" screenspace angle={0} dispose={null} />;
}

export function RatModel({ traits, lobby = false, reducedMotion = false, low = false, focus = "full" }: { traits: CharacterTraits; lobby?: boolean; reducedMotion?: boolean; low?: boolean; focus?: RatFocus }) {
  const { scene, animations } = useGLTF(asset("rat.glb"));
  const { quality } = useSettings();
  const pivot = useRef<Group>(null);
  const { camera, size, gl } = useThree();
  const motion = useRef({ pointer: -1, x: 0, time: 0, last: performance.now(), velocity: 0, angle: 0, breath: 0 });
  const framing = useRef({ initialized: false, elapsed: .5, y: 0, distance: 0, fromY: 0, fromDistance: 0, toY: 0, toDistance: 0 });
  const zones = useMemo(() => ({
    fur: { value: new Color() }, chest: { value: new Color() }, skin: { value: new Color() },
  }), []);
  const resources = useMemo(() => {
    const gradient = new DataTexture(new Uint8Array([55, 145, 255]), 3, 1, RedFormat);
    gradient.minFilter = gradient.magFilter = NearestFilter;
    gradient.generateMipmaps = false;
    gradient.needsUpdate = true;
    const material = new MeshToonMaterial({ vertexColors: true, gradientMap: gradient });
    material.onBeforeCompile = shader => {
      shader.uniforms.furTint = zones.fur;
      shader.uniforms.chestTint = zones.chest;
      shader.uniforms.skinTint = zones.skin;
      shader.fragmentShader = "uniform vec3 furTint;\nuniform vec3 chestTint;\nuniform vec3 skinTint;\n" + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          diffuseColor.rgb *= furTint * vColor.r + chestTint * vColor.g + skinTint * vColor.b;
        #else
          diffuseColor.rgb *= furTint;
        #endif
      `);
    };
    material.customProgramCacheKey = () => "rat-toon-zones-v1";
    const model = clone(scene);
    const eyeMaterials: MeshStandardMaterial[] = [];
    const outlined: { mesh: Mesh; thickness: number }[] = [];
    const gear: { mesh: Mesh; slot: GearSlot; value: string }[] = [];
    model.updateMatrixWorld(true);
    const box = new Box3().setFromObject(model);
    const dimensions = box.getSize(new Vector3());
    const unit = Math.max(.001, dimensions.x, dimensions.y, dimensions.z) / 2.7;
    // A gear piece with several materials loads as a group of meshes ("Gear_outfit_olive"
    // holding "..._1", "..._2"); toggle the named node itself, whichever it is.
    const gearName = /^Gear[._]([a-z]+)[._]([a-z0-9-]+)$/i;
    model.traverse(object => {
      const own = gearName.exec(object.name);
      if (own && gearSlots.includes(own[1].toLowerCase() as GearSlot)) {
        object.visible = false;
        gear.push({ mesh: object as Mesh, slot: own[1].toLowerCase() as GearSlot, value: own[2].toLowerCase() });
      }
    });
    model.traverse(object => {
      if (!(object instanceof Mesh)) return;
      let match: RegExpExecArray | null = null;
      for (let o: typeof object.parent = object; o && !match; o = o.parent) match = gearName.exec(o.name);
      if (object.name === "Rat") object.material = material;
      else if (match) {
        // Hair and moustaches are modelled near-white and take the Hair Color trait.
        const tintHair = (source: MeshStandardMaterial) => {
          if (source.name !== "Gear_Hair") return source;
          const copy = source.clone();
          eyeMaterials.push(copy);
          return copy;
        };
        object.material = Array.isArray(object.material) ? object.material.map(tintHair) : tintHair(object.material);
      }
      else {
        // Only clone recoloured eye materials; keep the cached GLTF untouched.
        const recolor = (source: MeshStandardMaterial) => {
          if (source.name !== "Eye_Lid" && source.name !== "Eye_Iris") return source;
          const copy = source.clone();
          eyeMaterials.push(copy);
          return copy;
        };
        object.material = Array.isArray(object.material) ? object.material.map(recolor) : recolor(object.material);
      }
      // GLTFLoader can remove dots from names; material names cover split primitives.
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const eye = /^Eye[._]?[LR]/.test(object.name) || materials.some(m => m.name === "Eye_White" || m.name === "Eye_Lid");
      if (object.name === "Rat" || eye || match) {
        const meshScale = object.getWorldScale(new Vector3());
        outlined.push({ mesh: object, thickness: (eye ? .003 : .012) * unit / Math.max(.001, Math.abs(meshScale.x), Math.abs(meshScale.y), Math.abs(meshScale.z)) });
      }
    });
    model.position.sub(box.getCenter(new Vector3()));
    return { model, material, gradient, eyeMaterials, outlined, dimensions, gear };
  }, [scene, zones]);
  const scale = 2.7 / Math.max(.001, resources.dimensions.y, resources.dimensions.x, resources.dimensions.z);
  const interaction = useLobbyRig(resources.model, animations, pivot, lobby, reducedMotion, scale);
  useLayoutEffect(() => {
    const worn = new Set(gearKeys(traits));
    for (const { mesh, slot, value } of resources.gear) {
      mesh.visible = worn.has(`${slot}.${value}`);
    }
  }, [resources, traits.outfit, traits.trousers, traits.footwear, traits.headwear, traits.neckwear, traits.glasses, traits.hairstyle, traits.moustache]);
  useLayoutEffect(() => {
    zones.fur.value.set(traits.furColor);
    zones.chest.value.set(traits.chestColor ?? "#e6dcc4");
    zones.skin.value.set(traits.skinColor ?? "#e8a0a0");
    resources.eyeMaterials.forEach(material => material.color.set(
      material.name === "Eye_Lid" ? traits.furColor : material.name === "Gear_Hair" ? traits.hairColor : traits.eyeColor));
  }, [traits.furColor, traits.chestColor, traits.skinColor, traits.eyeColor, zones, resources]);
  useEffect(() => () => {
    resources.material.dispose(); resources.gradient.dispose();
    resources.eyeMaterials.forEach(material => material.dispose());
    const skeletons = new Set<SkinnedMesh["skeleton"]>();
    resources.model.traverse(object => { if (object instanceof SkinnedMesh) skeletons.add(object.skeleton); });
    skeletons.forEach(skeleton => skeleton.dispose());
  }, [resources]);
  // Installed drei binds skinned outlines to the parent's skeleton. In this
  // version screenspace selects normal extrusion; angle=0 shares geometry.
  const outlines = !low && quality !== "low" && resources.outlined.map(({ mesh, thickness }) =>
    createPortal(<OwnedOutlines mesh={mesh} thickness={thickness} />, mesh));
  useLayoutEffect(() => {
    if (lobby || !(camera instanceof PerspectiveCamera)) return;
    // The box-derived sphere fits the tail at every yaw, with breathing margin.
    const radius = resources.dimensions.length() * 0.52;
    const vertical = camera.fov * Math.PI / 360;
    const horizontal = Math.atan(Math.tan(vertical) * size.width / Math.max(1, size.height));
    const fullDistance = radius / Math.sin(Math.min(vertical, horizontal));
    const [bottom, top] = focusBands[focus];
    const height = resources.dimensions.y;
    const y = height * ((bottom + top) / 2 - .5);
    // Fit the selected height with margin; allow width and depth at every yaw.
    const halfHeight = height * (top - bottom) * .58;
    const halfWidth = Math.min(Math.hypot(resources.dimensions.x, resources.dimensions.z) / 2, Math.max(halfHeight, height * .18));
    const distance = focus === "full" ? fullDistance : Math.max(halfHeight / Math.tan(vertical), halfWidth * 1.16 / Math.tan(horizontal)) + Math.hypot(resources.dimensions.x, resources.dimensions.z) / 2;
    const f = framing.current;
    f.fromY = f.y; f.fromDistance = f.distance;
    f.toY = y; f.toDistance = distance; f.elapsed = 0;
    if (!f.initialized || reducedMotion) {
      f.y = y; f.distance = distance; f.elapsed = .5;
    }
    f.initialized = true;
    // glTF is already Y-up: view from +Z to show the FACE.
    camera.position.set(0, f.y + f.distance * Math.sin(0.12), f.distance * Math.cos(0.12));
    camera.near = Math.max(0.001, height * .001);
    camera.far = fullDistance + radius * 3;
    camera.lookAt(0, f.y, 0);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height, resources, lobby, focus, reducedMotion]);
  useEffect(() => {
    if (lobby) return;
    const canvas = gl.domElement, m = motion.current;
    const down = (event: PointerEvent) => {
      if (m.pointer !== -1 || event.button !== 0) return;
      m.pointer = event.pointerId; m.x = event.clientX;
      m.time = m.last = performance.now(); m.velocity = 0;
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== m.pointer) return;
      const now = performance.now();
      const delta = (event.clientX - m.x) / Math.max(1, canvas.getBoundingClientRect().width) * Math.PI * 2;
      m.angle += delta;
      m.velocity = Math.max(-6, Math.min(6, delta / Math.max(0.008, (now - m.time) / 1000)));
      m.x = event.clientX; m.time = m.last = now;
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== m.pointer) return;
      if (performance.now() - m.time > 100 || event.type === "pointercancel") m.velocity = 0;
      m.pointer = -1; m.last = performance.now();
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("lostpointercapture", up);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
    };
  }, [gl, lobby]);
  useFrame((_, delta) => {
    const m = motion.current, dt = Math.min(delta, 0.05);
    if (lobby) {
      if (pivot.current) {
        m.breath += reducedMotion ? 0 : dt;
        // The asset's Idle owns breathing; only add a gentle presentation yaw.
        pivot.current.scale.y = 1;
        pivot.current.rotation.y = reducedMotion ? 0 : Math.sin(m.breath * 0.65) ** 3 * Math.PI / 15;
      }
      return;
    }
    if (m.pointer === -1) {
      m.angle += reducedMotion ? 0 : m.velocity * dt;
      m.velocity *= Math.exp(-4 * dt);
      if (!reducedMotion && performance.now() - m.last > 2000) m.angle += dt * 0.15;
    }
    m.breath += dt;
    if (pivot.current) {
      pivot.current.rotation.y = m.angle;
      // Idle owns breathing in previews, just as it does in the lobby.
      pivot.current.scale.y = 1;
      pivot.current.position.y = 0;
    }
    const f = framing.current;
    if (f.initialized && f.elapsed < .5) {
      f.elapsed = Math.min(.5, f.elapsed + delta);
      const t = f.elapsed / .5, eased = t * t * (3 - 2 * t);
      f.y = f.fromY + (f.toY - f.fromY) * eased;
      f.distance = f.fromDistance + (f.toDistance - f.fromDistance) * eased;
      camera.position.set(0, f.y + f.distance * Math.sin(.12), f.distance * Math.cos(.12));
      camera.lookAt(0, f.y, 0);
    }
  }, -1.5);
  if (lobby) return <group scale={scale} {...interaction}><group ref={pivot}>
    <group position={[0, resources.dimensions.y / 2, 0]}><primitive object={resources.model} dispose={null} />{outlines}</group>
  </group></group>;
  return <group ref={pivot}><primitive object={resources.model} dispose={null} />{outlines}</group>;
}

export default function Rat3D({ traits, height, focus = "full", owner }: { traits: CharacterTraits; height: number; focus?: RatFocus; owner: "character" | "profile" }) {
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(() => typeof document !== "undefined" && !document.hidden);
  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  if (!canUseWebGL()) return null;
  return <div className="rat-3d" style={{ width: "100%", height, minWidth: 0, overflow: "hidden" }}>
    <ManagedCanvas owner={owner} style={{ touchAction: "none", cursor: "grab" }} dpr={[1, 1.5]} gl={{ alpha: true, antialias: true }} frameloop={visible ? "always" : "never"} camera={{ fov: 36 }}>
      <hemisphereLight args={["#e6eeff", "#756456", .65]} />
      <directionalLight position={[-3, 4, 5]} color="#fff1df" intensity={2} />
      <directionalLight position={[3, 3, -4]} color="#ffc68a" intensity={1.2} />
      <Suspense fallback={<Html center><span aria-hidden style={{ display: "block", width: 18, height: 18, borderRadius: "50%", border: "2px solid #d8ad4e55" }} /></Html>}>
        <RatModel traits={traits} focus={focus} reducedMotion={reducedMotion} />
      </Suspense>
    </ManagedCanvas>
  </div>;
}
