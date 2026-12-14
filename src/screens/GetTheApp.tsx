import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton } from "@/ui/widgets";
import { appleHandheld } from "@/native/device";

/**
 * What a phone or tablet browser gets instead of the sign-in: the app.
 * Android chooses Google Play or the website APK; Apple devices are pointed at the
 * demo until there is an iPhone app. Desktop never sees this screen.
 */
export function GetTheApp() {
  const apple = appleHandheld();
  const go = (href: string) => window.location.assign(href);
  return (
    <Backdrop dim={0.6}>
      <div className="fade-in" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Panel style={{ width: 560, maxWidth: "94%", padding: 0, overflow: "hidden" }}>
          <Panel header className="blood-splat" style={{ padding: "16px 0" }}>
            <div className="font-display" style={{ textAlign: "center", fontSize: "var(--text-heading)", letterSpacing: 2 }}>
              {apple ? "iPhone app coming" : "Play on the app"}
            </div>
          </Panel>
          <div style={{ padding: "22px 26px", display: "flex", flexDirection: "column", gap: 12 }}>
            {apple ? null : (
              <StoneButton
                variant="primary"
                onClick={() => go("https://www.ratpool.example/?get=app")}
                style={{ fontSize: "var(--text-label)", padding: "14px 20px" }}
              >
                Download for Android
              </StoneButton>
            )}
            <StoneButton onClick={() => go("https://www.ratpool.example/demo/")} style={{ fontSize: "var(--text-label)", padding: "12px 20px" }}>
              Try the demo
            </StoneButton>
            <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", textAlign: "center" }}>
              {apple ? "Play the full game on desktop for now." : "Test USDC on devnet."}
            </div>
          </div>
        </Panel>
      </div>
    </Backdrop>
  );
}
