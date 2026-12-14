import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial } from "@react-three/drei/materials/MeshReflectorMaterial";
import { BlurPass } from "@react-three/drei/materials/BlurPass";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { HalfFloatType, Mesh, PlaneGeometry, ShaderMaterial, WebGLRenderTarget } from "three";

/** Drei's wet-concrete shader, with explicitly owned reflection/blur targets. */
export function WetFloor() {
  const { gl, scene, camera } = useThree();
  const floor = useRef<Mesh>(null);
  const resources = useRef<{
    reflector: Reflector; blur: BlurPass; blurred: WebGLRenderTarget; material: MeshReflectorMaterial;
  }>();
  useEffect(() => {
    const mesh = floor.current!;
    const geometry = new PlaneGeometry(40, 40);
    const reflector = new Reflector(geometry, { textureWidth: 512, textureHeight: 512, multisample: 0 });
    const blurred = new WebGLRenderTarget(512, 512, { type: HalfFloatType });
    const blur = new BlurPass({ gl, resolution: 512, width: 180, height: 70 });
    const material = new MeshReflectorMaterial({ color: "#222c27", roughness: .8, metalness: .25 });
    material.tDiffuse = reflector.getRenderTarget().texture;
    material.tDiffuseBlur = blurred.texture;
    material.textureMatrix = (reflector.material as ShaderMaterial).uniforms.textureMatrix.value;
    material.mirror = .3; material.mixStrength = .55; material.mixBlur = .85; material.hasBlur = true;
    material.defines = { USE_BLUR: "" };
    const previous = mesh.material;
    mesh.material = material;
    resources.current = { reflector, blur, blurred, material };
    return () => {
      resources.current = undefined; mesh.material = previous;
      reflector.dispose(); geometry.dispose(); blurred.dispose(); material.dispose();
      blur.renderTargetA.dispose(); blur.renderTargetB.dispose();
      blur.convolutionMaterial.dispose(); blur.screen.geometry.dispose();
    };
  }, [gl]);
  useFrame(() => {
    const r = resources.current, mesh = floor.current;
    if (!r || !mesh) return;
    const target = gl.getRenderTarget();
    mesh.updateWorldMatrix(true, false);
    r.reflector.matrixWorld.copy(mesh.matrixWorld);
    mesh.visible = false;
    try {
      // Reflector implements the three-argument form of the Mesh callback.
      (r.reflector.onBeforeRender as (renderer: typeof gl, world: typeof scene, view: typeof camera) => void).call(r.reflector, gl, scene, camera);
      r.blur.render(gl, r.reflector.getRenderTarget(), r.blurred);
    } finally { mesh.visible = true; gl.setRenderTarget(target); }
  });
  return <mesh ref={floor} rotation={[-Math.PI / 2, 0, 0]} position={[0, -.2, 0]}><planeGeometry args={[40, 40]} /><meshStandardMaterial color="#222c27" roughness={.8} /></mesh>;
}
