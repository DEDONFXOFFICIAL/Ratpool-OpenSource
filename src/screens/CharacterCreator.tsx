import { useEffect, useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, ScreenHeader, ScrollArea } from "@/ui/widgets";
import { RatPortrait } from "@/ui/RatPortrait";
import { CATEGORIES, defaultTraits, drawnTraits, randomTraits, SETS } from "@/state/traits";
import { Icon } from "@/ui/icons";
import type { CharacterTraits } from "@/state/types";
import { DB_ENABLED, INVITE_CODE_RE, savedInviteCode } from "@/chain/db";
import { arrivalInvite } from "@/native/arrivalInvite";

const GROUPS: { label: string; keys: (keyof CharacterTraits)[] }[] = [
  { label: "Colours", keys: ["furColor", "chestColor", "skinColor"] },
  { label: "Face", keys: ["hairstyle", "hairColor", "glasses"] },
  { label: "Gear", keys: ["headwear", "neckwear", "outfit", "trousers", "footwear"] },
];
// Ready-made looks: one per drawn outfit set (src/state/traits.ts SETS).
const CREWS = SETS;

export function CharacterCreator() {
  const { lockCharacter, go, character, redeemInvite, tutorialOffered } = useGame();
  // A friend's invite code, asked once, of a player building their first rat.
  // A browser that opened an invite link has it already (the website kept it);
  // the app looks for the one its download was handed (native/arrivalInvite),
  // and fills it in, so a player who skips the field still counts as invited
  // (owner, 2026-09-30). Whatever is filled in, the player can change.
  const firstRat = !character && DB_ENABLED;
  const [invite, setInvite] = useState(() => savedInviteCode() ?? "");
  useEffect(() => {
    if (!firstRat || invite) return;
    let live = true;
    void arrivalInvite().then((code) => {
      if (live && code) setInvite((typed) => typed || code);
    });
    return () => {
      live = false;
    };
    // Once, when the creator opens.
  }, []);
  // A returning player starts from their own rat and name, both free to change.
  const [traits, setTraits] = useState<CharacterTraits>(() => (character ? drawnTraits(character.traits) : defaultTraits()));
  const [name, setName] = useState(character?.displayName ?? "");
  const [confirming, setConfirming] = useState(false);
  const [group, setGroup] = useState(0);
  const [active, setActive] = useState<keyof CharacterTraits>("furColor");
  const [locks, setLocks] = useState<Set<keyof CharacterTraits>>(new Set());
  const [view, setView] = useState<"front" | "side">("front");
  const category = CATEGORIES.find(c => c.key === active)!;
  const canLock = name.trim().length >= 3;
  const randomize = () => setTraits(previous => {
    const next = randomTraits();
    // Locks belong to experimentation, never to saved character or network data.
    for (const key of locks) Object.assign(next, { [key]: previous[key] });
    return next;
  });
  const doLock = () => {
    lockCharacter({ traits, displayName: name.trim(), lockedAt: null });
    const code = invite.trim().toUpperCase();
    if (firstRat && INVITE_CODE_RE.test(code)) {
      // Not waited on: a code that does not work never stands between a
      // player and their rat. What happened is kept for the Profile's invites.
      void redeemInvite(code)
        .then(() => rememberClaim(code, null))
        .catch((e) => rememberClaim(code, (e as Error).message));
    }
    // A new rat goes to the walkthrough's offer before the menu (owner, 2026-10-20).
    go(tutorialOffered ? "hub" : "guide");
  };
  const inviteOk = !invite.trim() || INVITE_CODE_RE.test(invite.trim().toUpperCase());

  return (
    <Backdrop dim={0.5} badge={false}>
      <div className="screen fade-in">
        <ScreenHeader title="Build Your Rat" crest />
        <div className="creator-workbench">
          <div className="creator-preview" style={{ minWidth: 0, overflowY: "auto", justifyContent: "safe center" }}>
            <div className="creator-segments" style={{ flexShrink: 0, minWidth: 0 }} aria-label="Preview angle">
              <button className="btn" aria-pressed={view === "front"} onClick={() => setView("front")}>Front</button>
              <button className="btn" aria-pressed={view === "side"} onClick={() => setView("side")}>In match</button>
            </div>
            <Panel className="creator-plinth">
              <RatPortrait traits={traits} width={250} animated view={view} />
            </Panel>
            <StoneButton variant="gold" onClick={randomize}><Icon name="dice" size={16} /> Randomize</StoneButton>
            <div className="creator-segments creator-crews" aria-label="Starting crew">
              {CREWS.map(crew => <button className="btn" key={crew.label} onClick={() => setTraits({ ...defaultTraits(), ...crew.traits })}>{crew.label}</button>)}
            </div>
          </div>
          <div className="creator-picker" style={{ minWidth: 0 }}>
            <div className="creator-segments" aria-label="Trait groups">
              {GROUPS.map((entry, i) => <button className="btn" key={entry.label} aria-pressed={group === i} onClick={() => { setGroup(i); setActive(entry.keys[0]); }}>{entry.label}</button>)}
            </div>
            <div className="creator-categories" style={{ flexWrap: "wrap", flexShrink: 0 }}>
              {CATEGORIES.filter(c => GROUPS[group].keys.includes(c.key)).map(c => <button className="btn" key={c.key} aria-pressed={active === c.key} onClick={() => setActive(c.key)}>{c.label}{locks.has(c.key) ? " •" : ""}</button>)}
            </div>
            <div className="creator-trait-heading" style={{ flexShrink: 0 }}>
              <span className="font-display">{category.label}</span>
              <button className="btn" aria-pressed={locks.has(active)} onClick={() => setLocks(old => { const next = new Set(old); if (next.has(active)) next.delete(active); else next.add(active); return next; })}>{locks.has(active) ? "Pinned" : "Pin for random"}</button>
            </div>
            <ScrollArea className="creator-options">
              <div className="creator-option-grid">
                {category.options.map(option => {
                  const selected = traits[active] === option.value;
                  const swatch = ["furColor", "chestColor", "skinColor"].includes(active);
                  return <button className="creator-option" style={{ minWidth: 0 }} key={option.id} aria-pressed={selected} aria-label={option.label} title={option.label} onClick={() => setTraits(t => ({ ...t, [active]: option.value }))}>
                    {swatch ? <span className="creator-swatch" style={{ background: option.value }} /> : <RatPortrait traits={{ ...traits, [active]: option.value }} width={62} animated={false} crop={["hairstyle", "hairColor", "moustache", "glasses", "headwear", "eyeColor"].includes(active) ? "bust" : "full"} />}
                    <span style={{ minWidth: 0, flex: 1 }}>{option.label}</span>
                  </button>;
                })}
              </div>
            </ScrollArea>
            <div className="creator-lock-row" style={{ flexWrap: "wrap" }}>
              <input value={name} maxLength={16} onChange={e => setName(e.target.value.replace(/[^\w \-]/g, ""))} placeholder="ENTER NAME" aria-label="Rat name" className="font-display field" data-gamepad-default />
              <StoneButton variant="primary" disabled={!canLock} onClick={() => setConfirming(true)}>Lock In Rat</StoneButton>
            </div>
          </div>
        </div>
      </div>
      {confirming && (
        <div className="scrim">
          <Panel style={{ width: 640, maxWidth: "calc(100% - 48px)", padding: 0, overflow: "hidden" }} className="fade-in">
            <Panel header className="blood-splat" style={{ padding: "12px 0" }}>
              <div className="font-display" style={{ textAlign: "center", fontSize: "var(--text-title)" }}>
                Name and look are permanent
              </div>
            </Panel>
            <div style={{ padding: 24, textAlign: "center" }}>
              <p style={{ minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontSize: "var(--text-body)", color: "var(--bone-dim)", lineHeight: 1.5 }}>
                <b style={{ color: "var(--bone)" }}>{name.trim()}</b>
              </p>
              {firstRat && (
                <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", marginTop: 10, letterSpacing: 1.4 }}>Invite code</div>
              )}
              {firstRat && (
                <input
                  value={invite}
                  maxLength={6}
                  onChange={(e) => setInvite(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                  placeholder="INVITE CODE (OPTIONAL)"
                  aria-label="Invite code"
                  className="font-display field"
                  style={{ marginTop: 4, width: 260, maxWidth: "100%", textAlign: "center", letterSpacing: 3, borderColor: inviteOk ? undefined : "var(--loss)" }}
                />
              )}
              <div style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 18 }}>
                <StoneButton onClick={() => setConfirming(false)} style={{ fontSize: "var(--text-body)" }}>
                  Go Back
                </StoneButton>
                <StoneButton variant="gold" onClick={doLock} disabled={!inviteOk} style={{ fontSize: "var(--text-body)" }}>
                  Lock It In
                </StoneButton>
              </div>
            </div>
          </Panel>
        </div>
      )}
    </Backdrop>
  );
}


/** What became of an invite code used at sign-up, for the Profile's invites to show. */
function rememberClaim(code: string, error: string | null) {
  try {
    localStorage.setItem("ratpool.refclaim", JSON.stringify({ code, error, at: Date.now() }));
  } catch {
    /* only a note */
  }
}
