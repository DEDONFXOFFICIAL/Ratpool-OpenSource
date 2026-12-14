import { assetUrl } from "@/assetUrl";

const sources = {
  ammo: assetUrl("assets/ui/field/ammo-crate.png"),
  health: assetUrl("assets/ui/field/medical-kit.png"),
  fuel: assetUrl("assets/ui/field/jet-fuel.png"),
  leaderboard: assetUrl("assets/ui/field/rank-banner.png"),
  settings: assetUrl("assets/ui/field/field-controls.png"),
  gas: assetUrl("assets/items/v2/grenade.png"),
};

export const fieldIconSrc = (name: keyof typeof sources) => sources[name];

export function FieldIcon({ name, size = 24 }: { name: keyof typeof sources; size?: number }) {
  return <img className="field-icon" src={fieldIconSrc(name)} width={size} height={size} alt="" draggable={false} />;
}
