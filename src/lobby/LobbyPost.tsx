import { memo, useContext, useLayoutEffect, useMemo } from "react";
import { Bloom, EffectComposer, EffectComposerContext, Noise, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";

// v2 removes its generated passes on unmount without disposing them. Capture
// the complete pipeline while mounted so all targets and passes are released.
function DisposePipeline() {
  const { composer } = useContext(EffectComposerContext);
  const owned = useMemo(() => ({ generation: 0, passes: new Set(composer.passes) }), [composer]);
  useLayoutEffect(() => {
    const generation = ++owned.generation;
    const addPass = composer.addPass;
    // Parent layout effects assemble/reassemble passes after this child effect.
    // Retain removed passes too, including those replaced by StrictMode replay.
    composer.passes.forEach(pass => owned.passes.add(pass));
    const track: typeof composer.addPass = function (pass, ...args) {
      owned.passes.add(pass);
      return addPass.call(composer, pass, ...args);
    };
    composer.addPass = track;
    return () => {
      if (composer.addPass === track) composer.addPass = addPass;
      queueMicrotask(() => {
        if (owned.generation !== generation) return;
        owned.passes.forEach(pass => { composer.removePass(pass); pass.dispose(); });
        owned.passes.clear();
        composer.dispose();
      });
    };
  }, [composer, owned]);
  return null;
}

/** Only mounted on high. Use the public React API (pnpm keeps its engine private). */
export const LobbyPost = memo(function LobbyPost() {
  return <EffectComposer multisampling={0}>
    <Bloom luminanceThreshold={1.1} intensity={.45} mipmapBlur />
    {/* postprocessing ToneMappingMode.ACES_FILMIC = 6. */}
    <ToneMapping mode={6} />
    <Vignette offset={.25} darkness={.38} />
    <Noise premultiply opacity={.022} />
    <SMAA />
    <DisposePipeline />
  </EffectComposer>;
});
