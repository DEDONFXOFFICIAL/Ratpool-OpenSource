import React from "react";
import { assetUrl } from "@/assetUrl";
import { Badge } from "./widgets";

/**
 * Shared sewer backdrop used behind every menu-style screen. This is the
 * reconstructed clean plate of the key art (no logo lockup, no burned-in UI),
 * dimmed just enough that stone panels read on top of it — matching the
 * approved screen designs.
 */
export function Backdrop({
  children,
  badge = true,
  dim = 0.5,
  className,
}: {
  children?: React.ReactNode;
  badge?: boolean;
  dim?: number;
  className?: string;
}) {
  return (
    <div className={className} style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: `url('${assetUrl("assets/sewer-bg.jpg")}')`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(120% 95% at 50% 42%, rgba(0,0,0,${Math.max(0, dim - 0.22)}), rgba(0,0,0,${Math.min(0.92, dim + 0.28)}))`,
        }}
      />
      {/* Deliberately modest: at its old size the badge sat on top of real
          content — a match-history row, in the case of the profile. Screens with
          their own header pass badge={false} and place it in the flow instead. */}
      {badge && (
        <Badge
          size={72}
          style={{
            position: "absolute",
            top: "calc(12px + var(--safe-t, 0px))",
            right: "calc(18px + var(--safe-r, 0px))",
            zIndex: 5,
            opacity: 0.9,
          }}
        />
      )}
      {/* The art above bleeds under a camera cutout; the screen's content is
          held inside the safe area so the cutout never covers a control. */}
      <div
        style={{
          position: "absolute",
          inset: "var(--safe-t, 0px) var(--safe-r, 0px) var(--safe-b, 0px) var(--safe-l, 0px)",
          zIndex: 2,
        }}
      >
        {children}
      </div>
    </div>
  );
}
