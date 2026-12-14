import { useLayoutEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Group, Mesh, MeshDepthMaterial, OrthographicCamera, PlaneGeometry, ShaderMaterial, WebGLRenderTarget } from "three";
import { HorizontalBlurShader } from "three/examples/jsm/shaders/HorizontalBlurShader.js";
import { VerticalBlurShader } from "three/examples/jsm/shaders/VerticalBlurShader.js";

/** Contact-shadow targets and blur resources are owned by this effect. */
export function ContactShadows({ position, opacity, scale, blur, far, resolution }: {
  position: [number, number, number]; opacity: number; scale: number; blur: number; far: number; resolution: number;
}) {
  const { gl, scene } = useThree();
  const group = useRef<Group>(null);
  const plane = useRef<Mesh>(null);
  const resources = useRef<{
    target: WebGLRenderTarget; scratch: WebGLRenderTarget; camera: OrthographicCamera;
    depth: MeshDepthMaterial; horizontal: ShaderMaterial; vertical: ShaderMaterial; quad: Mesh;
  }>();
  useLayoutEffect(() => {
    const target = new WebGLRenderTarget(resolution, resolution);
    const scratch = new WebGLRenderTarget(resolution, resolution);
    target.texture.generateMipmaps = scratch.texture.generateMipmaps = false;
    const camera = new OrthographicCamera(-scale / 2, scale / 2, scale / 2, -scale / 2, 0, far);
    camera.position.set(...position); camera.up.set(0, 0, 1); camera.lookAt(position[0], position[1] + 1, position[2]);
    camera.updateMatrixWorld();
    const depth = new MeshDepthMaterial({ depthTest: false, depthWrite: false });
    depth.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec4( vec3( 1.0 - fragCoordZ ), opacity )', 'vec4( vec3(0.0), 1.0 - fragCoordZ )');
    };
    const horizontal = new ShaderMaterial(HorizontalBlurShader);
    const vertical = new ShaderMaterial(VerticalBlurShader);
    horizontal.depthTest = vertical.depthTest = false;
    const geometry = new PlaneGeometry(scale, scale).rotateX(Math.PI / 2);
    const quad = new Mesh(geometry, horizontal);
    quad.position.set(...position); quad.updateMatrixWorld();
    const material = plane.current!.material as import("three").MeshBasicMaterial;
    material.map = target.texture; material.needsUpdate = true;
    resources.current = { target, scratch, camera, depth, horizontal, vertical, quad };
    return () => {
      resources.current = undefined;
      material.map = null;
      target.dispose(); scratch.dispose(); depth.dispose();
      horizontal.dispose(); vertical.dispose(); geometry.dispose();
    };
  }, [gl, resolution, scale, far, position[0], position[1], position[2]]);
  useFrame(() => {
    const r = resources.current;
    if (!r || !group.current) return;
    const target = gl.getRenderTarget(), background = scene.background, override = scene.overrideMaterial;
    group.current.visible = false;
    try {
      scene.background = null; scene.overrideMaterial = r.depth;
      gl.setRenderTarget(r.target); gl.clear(); gl.render(scene, r.camera);
      scene.overrideMaterial = override;
      for (const strength of [blur, blur * .4]) {
        r.quad.material = r.horizontal;
        r.horizontal.uniforms.tDiffuse.value = r.target.texture;
        r.horizontal.uniforms.h.value = strength / 256;
        gl.setRenderTarget(r.scratch); gl.render(r.quad, r.camera);
        r.quad.material = r.vertical;
        r.vertical.uniforms.tDiffuse.value = r.scratch.texture;
        r.vertical.uniforms.v.value = strength / 256;
        gl.setRenderTarget(r.target); gl.render(r.quad, r.camera);
      }
    } finally {
      scene.background = background; scene.overrideMaterial = override;
      group.current.visible = true; gl.setRenderTarget(target);
    }
  });
  return <group ref={group} position={position}>
    <mesh ref={plane} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[scale, scale]} />
      <meshBasicMaterial transparent opacity={opacity} depthWrite={false} />
    </mesh>
  </group>;
}
