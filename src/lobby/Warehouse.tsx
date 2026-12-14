import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useTexture } from "@react-three/drei";
import { WetFloor } from "./WetFloor";
import { AdditiveBlending, CanvasTexture, Group, MeshStandardMaterial, PointLight, Sprite, SRGBColorSpace } from "three";

function Crate({ position, angle, color }: { position: [number, number, number]; angle: number; color: string }) {
  return <group position={position} rotation={[0, angle, 0]}>
    <mesh><boxGeometry args={[1.05, .95, .95]} /><meshStandardMaterial color={color} roughness={.92} /></mesh>
    {[-.39, .39].map(x => <mesh key={x} position={[x, 0, .49]}><boxGeometry args={[.09, .96, .045]} /><meshStandardMaterial color="#242b25" metalness={.65} roughness={.68} /></mesh>)}
    <mesh position={[0, 0, .51]} rotation={[0, 0, .68]}><boxGeometry args={[.095, 1.1, .05]} /><meshStandardMaterial color="#655440" roughness={.9} /></mesh>
    {[-.4, .4].map(y => <mesh key={y} position={[0, y, .49]}><boxGeometry args={[1.08, .08, .055]} /><meshStandardMaterial color="#78644b" roughness={.88} /></mesh>)}
  </group>;
}
function Barrel({ x, z, color }: { x: number; z: number; color: string }) {
  return <group position={[x, .42, z]} rotation={[0, x * .2, 0]}>
    <mesh><cylinderGeometry args={[.39, .39, 1.2, 24]} /><meshStandardMaterial color={color} metalness={.65} roughness={.64} /></mesh>
    {[-.45, 0, .45].map(y => <mesh key={y} position={[0, y, 0]}><cylinderGeometry args={[.405, .405, .045, 24]} /><meshStandardMaterial color="#393e37" metalness={.8} roughness={.48} /></mesh>)}
    <mesh position={[.15, .607, .06]}><cylinderGeometry args={[.065, .065, .018, 12]} /><meshStandardMaterial color="#151d19" metalness={.7} roughness={.6} /></mesh>
  </group>;
}
export function Warehouse({ x, high, particles, reduced, intro }: { x: number; high: boolean; particles: boolean; reduced: boolean; intro: { value: number } }) {
  const [wallSource, crestSource] = useTexture([`${import.meta.env.BASE_URL}assets/sewer-bg.jpg`, `${import.meta.env.BASE_URL}assets/badge.png`]);
  const textures = useMemo(() => {
    const wall = wallSource.clone(), crest = crestSource.clone();
    wall.colorSpace = crest.colorSpace = SRGBColorSpace;
    wall.needsUpdate = crest.needsUpdate = true;
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255,245,220,.65)"); gradient.addColorStop(.35, "rgba(220,230,220,.25)"); gradient.addColorStop(1, "rgba(220,230,220,0)");
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64);
    return { wall, crest, soft: new CanvasTexture(canvas) };
  }, [wallSource, crestSource]);
  useEffect(() => () => Object.values(textures).forEach(t => t.dispose()), [textures]);
  const light = useRef<PointLight>(null), bulb = useRef<MeshStandardMaterial>(null), steam = useRef<Group>(null);
  const time = useRef(0);
  useFrame((_, delta) => {
    time.current += reduced ? 0 : Math.min(delta, .05);
    const t = time.current;
    const startup = intro.value < .08 ? .03 : intro.value < .17 ? .75 : intro.value < .22 ? .15 : Math.min(1, intro.value * 2);
    const phase = t % 19;
    const flicker = !reduced && phase > 17.4 && phase < 17.58 ? .88 + .12 * Math.sin(t * 95) ** 2 : 1;
    if (light.current) light.current.intensity = 5 * startup * flicker;
    if (bulb.current) bulb.current.emissiveIntensity = 5 * startup * flicker;
    steam.current?.children.forEach((child, i) => {
      const sprite = child as Sprite, life = (t * .21 + i / 6) % 1;
      sprite.position.set(Math.sin(t * .45 + i) * life * .3, life * 1.7, Math.cos(i * 2) * .13);
      sprite.scale.setScalar(.22 + life * .85);
      sprite.material.opacity = Math.sin(life * Math.PI) * .13;
    });
  });
  return <>
    <mesh position={[0, 3.4, -5.8]}><boxGeometry args={[30, 7.2, .25]} /><meshStandardMaterial map={textures.wall} color="#7a8273" roughness={.96} /></mesh>
    <mesh position={[x + .35, 2.9, -5.655]}><planeGeometry args={[2.1, 2.1 * (crestSource.image as HTMLImageElement).height / (crestSource.image as HTMLImageElement).width]} /><meshStandardMaterial map={textures.crest} transparent roughness={1} depthWrite={false} polygonOffset polygonOffsetFactor={-1} /></mesh>
    {[-8.5, 8.5].map(side => <mesh key={side} position={[side, 3.3, -2]}><boxGeometry args={[.3, 7, 8]} /><meshStandardMaterial color="#28332e" roughness={.95} /></mesh>)}
    {[1.1, 4.5].map(y => <group key={y} position={[0, y, -5.35]}>
      <mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[.11, .11, 24, 16]} /><meshStandardMaterial color={y === 1.1 ? "#544738" : "#485950"} metalness={.72} roughness={.58} /></mesh>
      {[-8, -5, -2, 1, 4, 7].map(px => <group key={px} position={[px, 0, 0]}>
        <mesh><boxGeometry args={[.11, .42, .31]} /><meshStandardMaterial color="#252c29" metalness={.8} roughness={.6} /></mesh>
        <mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[.14, .14, .15, 16]} /><meshStandardMaterial color="#8a7855" metalness={.75} roughness={.5} /></mesh>
      </group>)}
    </group>)}
    <Crate position={[x - 2.1, .3, -2.5]} angle={.15} color="#5b513e" />
    <Crate position={[x - 2.05, 1.25, -2.5]} angle={-.08} color="#716247" />
    <Crate position={[x - 3.15, .3, -3.1]} angle={-.2} color="#474b3a" />
    <Crate position={[x + 2.55, .3, -3]} angle={-.18} color="#60553f" />
    <Barrel x={x + 1.95} z={-2.1} color="#314b45" /><Barrel x={x + 3.1} z={-2} color="#62503b" />
    <group position={[x, 3.8, 0]}>
      <mesh position={[0, 1.3, 0]}><cylinderGeometry args={[.022, .022, 2.5, 8]} /><meshStandardMaterial color="#181e1b" roughness={.7} /></mesh>
      <mesh><coneGeometry args={[.5, .3, 32, 1, true]} /><meshStandardMaterial color="#293c35" metalness={.8} roughness={.4} side={2} /></mesh>
      <mesh position={[0, -.13, 0]}><sphereGeometry args={[.115, 16, 12]} /><meshStandardMaterial ref={bulb} color="#ffe7b0" emissive="#ffe2a0" emissiveIntensity={5} /></mesh>
      <pointLight ref={light} position={[0, -.28, 0]} color="#ffe6b0" intensity={5} distance={12} decay={2} />
    </group>
    {high ? <WetFloor /> : <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -.2, 0]}><planeGeometry args={[40, 40]} /><meshStandardMaterial color="#1b2420" roughness={.94} /></mesh>}
    {!high && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x, -.19, 0]}><planeGeometry args={[7, 7]} /><meshBasicMaterial map={textures.soft} color="#b59b59" transparent opacity={.24} blending={AdditiveBlending} depthWrite={false} /></mesh>}
    <group position={[x - 1.8, -.17, .4]}>
      <mesh><boxGeometry args={[.7, .035, .8]} /><meshStandardMaterial color="#080e0c" roughness={1} /></mesh>
      {Array.from({ length: 8 }, (_, i) => <mesh key={i} position={[-.3 + i * .085, .025, 0]}><boxGeometry args={[.026, .035, .8]} /><meshStandardMaterial color="#46524b" metalness={.85} roughness={.65} /></mesh>)}
      {particles && !reduced && <group ref={steam}>{Array.from({ length: 6 }, (_, i) => <sprite key={i}><spriteMaterial map={textures.soft} transparent opacity={0} blending={AdditiveBlending} depthWrite={false} /></sprite>)}</group>}
    </group>
  </>;
}
