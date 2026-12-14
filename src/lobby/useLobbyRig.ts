import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { AnimationMixer, LoopOnce, MathUtils, Quaternion, Vector3, type AnimationClip, type AnimationAction, type Group, type Object3D } from "three";
import { sfx } from "@/audio/sfx";

/** Own the mixer so restoring, sampling and additive motion have explicit ordering. */
export function useLobbyRig(model: Object3D, clips: AnimationClip[], pivot: RefObject<Group>, enabled: boolean, reduced: boolean, scale: number) {
  const { gl, pointer, camera } = useThree();
  const rig = useMemo(() => {
    const mixer = new AnimationMixer(model);
    const idleClip = clips.find(c => c.name === "Idle");
    const bones = ["neck", "head", "tail1", "tail2", "tail3", "tail4", "tail5"].map(name => {
      const bone = model.getObjectByName(name);
      return { bone, rest: bone?.quaternion.clone() ?? new Quaternion(), base: bone?.quaternion.clone() ?? new Quaternion(), angle: 0, velocity: 0 };
    });
    return { mixer, idle: idleClip ? mixer.clipAction(idleClip) : undefined, bones,
      emotes: clips.filter(c => c.name.startsWith("Emote_")), extra: new Quaternion(), axis: new Vector3(), projected: new Vector3(),
      active: null as AnimationAction | null, returning: false, yaw: 0, pitch: 0, time: 0, hop: 1, lastAngle: 0, initialized: false };
  }, [model, clips]);
  const activity = useRef(-Infinity);
  const tap = useRef({ id: -1, x: 0, y: 0, time: 0, moved: false });
  useEffect(() => {
    rig.idle?.reset().play();
    return () => {
      rig.mixer.stopAllAction(); rig.mixer.uncacheRoot(model);
    };
  }, [model, rig]);
  useEffect(() => {
    if (!enabled) return;
    const canvas = gl.domElement;
    const move = (e: PointerEvent) => {
      activity.current = performance.now();
      const t = tap.current;
      if (t.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 7) t.moved = true;
    };
    const cancel = () => { tap.current.id = -1; };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointercancel", cancel);
    canvas.addEventListener("lostpointercapture", cancel);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("lostpointercapture", cancel);
      rig.bones.forEach(b => { b.bone?.quaternion.copy(b.rest); b.base.copy(b.rest); b.angle = b.velocity = 0; });
      rig.active = null; rig.initialized = false;
      if (pivot.current) pivot.current.position.y = 0;
    };
  }, [enabled, gl, model, rig]);
  useFrame((_, delta) => {
    const dt = Math.min(delta, .05);
    if (!enabled) {
      rig.mixer.update(reduced ? 0 : dt);
      return;
    }
    rig.bones.forEach(({ bone, base }) => bone?.quaternion.copy(base));
    rig.mixer.update(reduced ? 0 : dt);
    rig.bones.forEach(({ bone, base }) => { if (bone) base.copy(bone.quaternion); });
    if (rig.active) {
      const fade = Math.min(.2, rig.active.getClip().duration / 3);
      if (!rig.returning && rig.active.time >= rig.active.getClip().duration - fade) {
        rig.idle?.reset().play(); if (rig.idle) rig.active.crossFadeTo(rig.idle, fade, false);
        if (!rig.idle) rig.active.fadeOut(fade);
        rig.returning = true;
      }
      if (rig.active.time >= rig.active.getClip().duration) { rig.active.stop(); rig.active = null; }
    }
    if (reduced) { if (pivot.current) pivot.current.position.y = 0; return; }
    rig.time += dt; rig.hop = Math.min(1, rig.hop + dt / .35);
    const engaged = performance.now() - activity.current < 3000;
    const head = rig.bones[1].bone ?? model;
    head.getWorldPosition(rig.projected).project(camera);
    const horizontal = MathUtils.clamp((pointer.x - rig.projected.x) * 1.5, -1, 1);
    const vertical = MathUtils.clamp((pointer.y - rig.projected.y) * 1.5, -1, 1);
    rig.yaw = MathUtils.damp(rig.yaw, engaged ? horizontal * Math.PI * 25 / 180 : 0, 6, dt);
    rig.pitch = MathUtils.damp(rig.pitch, engaged ? -vertical * Math.PI * 12 / 180 : 0, 6, dt);
    const reaction = Math.sin(rig.hop * Math.PI);
    if (pivot.current) pivot.current.position.y = reaction * .04 / scale;
    // Include the presentation sway as well as the turntable; neither depends on mesh shape.
    const angle = (pivot.current?.parent?.parent?.rotation.y ?? 0) + (pivot.current?.rotation.y ?? 0);
    const speed = rig.initialized ? MathUtils.clamp((angle - rig.lastAngle) / Math.max(dt, .001), -6, 6) : 0;
    rig.lastAngle = angle; rig.initialized = true;
    rig.bones.forEach((b, i) => {
      if (!b.bone) return;
      if (i < 2) {
        const weight = i === 0 ? .4 : .6;
        b.bone.quaternion.multiply(rig.extra.setFromAxisAngle(rig.axis.set(0, 1, 0), rig.yaw * weight));
        b.bone.quaternion.multiply(rig.extra.setFromAxisAngle(rig.axis.set(1, 0, 0), rig.pitch * weight));
        if (i === 1) b.bone.quaternion.multiply(rig.extra.setFromAxisAngle(rig.axis.set(0, 0, 1), reaction * .14));
      } else {
        const target = MathUtils.clamp(-speed * .055 + Math.sin(rig.time * 1.3 - i * .55) * .035 + (i > 2 ? rig.bones[i - 1].angle * .3 : 0), -.24, .24);
        // Substeps keep the spring stable even at the degradation threshold.
        const steps = Math.ceil(dt / .008), step = dt / steps;
        for (let n = 0; n < steps; n++) { b.velocity += ((target - b.angle) * 42 - b.velocity * 8) * step; b.angle += b.velocity * step; }
        b.bone.quaternion.multiply(rig.extra.setFromAxisAngle(rig.axis.set(0, 1, 0), b.angle));
      }
    });
  }, -1);
  return {
    onPointerDown: (e: ThreeEvent<PointerEvent>) => {
      if (!enabled || e.button !== 0 || (tap.current.id !== -1 && tap.current.id !== e.pointerId)) return;
      activity.current = performance.now();
      tap.current = { id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now(), moved: false };
    },
    onPointerUp: (e: ThreeEvent<PointerEvent>) => {
      const t = { ...tap.current }; tap.current.id = -1;
      if (t.id !== e.pointerId || t.moved || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 7 || performance.now() - t.time > 500 || reduced || rig.active || rig.hop < 1) return;
      if (rig.emotes.length) {
        const action = rig.mixer.clipAction(rig.emotes[Math.floor(Math.random() * rig.emotes.length)]);
        action.reset().setLoop(LoopOnce, 1); action.clampWhenFinished = true; action.play();
        if (rig.idle) action.crossFadeFrom(rig.idle, .18, false); else action.fadeIn(.18);
        rig.active = action; rig.returning = false;
      } else rig.hop = 0;
      sfx.play(rig.emotes.length ? "select" : "jump");
    },
  };
}
