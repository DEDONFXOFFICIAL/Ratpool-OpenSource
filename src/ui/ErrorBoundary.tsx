import React from "react";

/**
 * A last resort. The sign-in SDK is a lazy chunk, fetched over whatever
 * connection the phone has; if it fails to load, or anything under here
 * throws while rendering, React tears down the whole tree and leaves a black
 * screen with no way out — which is one of the shapes "nothing responds on my
 * phone" takes. This catches that and offers a reload instead of a void.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("[app] uncaught error", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "var(--space-4)",
          padding: "var(--space-5)",
          textAlign: "center",
          background: "var(--bg-0)",
          color: "var(--bone)",
          fontFamily: "var(--font-read)",
        }}
      >
        <div className="font-display" role="alert" style={{ fontSize: "var(--text-title)" }}>Something went wrong.</div>
        <button
          className="btn btn--gold"
          onClick={() => window.location.reload()}
          style={{
            fontSize: "var(--text-body)",
            padding: "var(--space-2) var(--space-5)",
            minHeight: "var(--control-size)",
          }}
        >
          Reload
        </button>
      </div>
    );
  }
}
