import { useEffect, useState } from "react";
import { inviteLink, type InviteInfo } from "@/chain/db";
import { useGame } from "@/state/store";
import { Sheet } from "./Sheet";
import { StoneButton, UIState } from "./widgets";

export function InviteSheet({ onClose }: { onClose: () => void }) {
  const { inviteInfo, publicKey } = useGame();
  const [info, setInfo] = useState<InviteInfo>();
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!publicKey) return;
    let active = true;
    setInfo(undefined);
    setLoading(true);
    setFeedback("");
    void inviteInfo().then((result) => {
      if (active) setInfo(result);
    }).catch(() => {
      if (active) setFeedback("Couldn’t load your invites. Try again.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [inviteInfo, publicKey, retry]);

  const loadMore = async () => {
    if (info?.nextOffset == null || loading) return;
    setLoading(true);
    setFeedback("");
    try {
      const page = await inviteInfo(info.nextOffset);
      setInfo((current) => current && ({
        ...current,
        recent: [...current.recent, ...page.recent],
        nextOffset: page.nextOffset,
      }));
    } catch {
      setFeedback("Couldn’t load more invites. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`${label} copied.`);
    } catch {
      setFeedback(`Couldn’t copy. Select the ${label.toLowerCase()} to copy it.`);
    }
  };

  const link = info && inviteLink(info.code);
  return (
    <Sheet title="Invite Friends" onClose={onClose} width={500}>
      {!publicKey ? <UIState>Sign in to get your invite link.</UIState> : !info ? (
        loading ? <UIState kind="loading">Loading invites…</UIState>
          : <StoneButton onClick={() => setRetry((previous) => previous + 1)}>Try again</StoneButton>
      ) : (
        <>
          <div className="invite-link" tabIndex={0}>{link}</div>
          <div className="invite-actions">
            <StoneButton variant="gold" onClick={() => void copy(link!, "Link")}>Copy link</StoneButton>
            <StoneButton onClick={() => void copy(info.code, "Code")}>Copy code</StoneButton>
            {typeof navigator.share === "function" && (
              <StoneButton onClick={() => void navigator.share({ title: "RatPool", url: link }).catch(() => {})}>Share</StoneButton>
            )}
          </div>
          <p className="invite-summary">Code <strong>{info.code}</strong> · {info.invited} invited · {info.verified} joined · {(info.points ?? 0).toLocaleString()} points</p>
          {info.recent.length > 0 && (
            <ul className="invite-list" tabIndex={0} aria-label="Invited players">
              {info.recent.map((invite, index) => (
                <li key={`${invite.at}:${index}`}>
                  <span title={invite.name}>{invite.name}</span>
                  <span className={invite.verified ? "invite-joined" : undefined}>{invite.verified ? "Joined" : "Signed up"}</span>
                </li>
              ))}
            </ul>
          )}
          {info.nextOffset != null && (
            <StoneButton onClick={() => void loadMore()} disabled={loading}>{loading ? "Loading…" : "Load more"}</StoneButton>
          )}
        </>
      )}
      {feedback && <p className="invite-summary" role="status">{feedback}</p>}
    </Sheet>
  );
}
