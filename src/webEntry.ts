import { handheldBrowser } from "./native/device";

// Route before loading the arena, sign-in or audio. Keep only a valid invite.
if (handheldBrowser()) {
  const target = new URL("/?get=app", location.origin);
  const ref = new URLSearchParams(location.search).get("ref")?.toUpperCase();
  if (ref && /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(ref)) {
    target.searchParams.set("ref", ref);
  }
  location.replace(target.href);
} else {
  void import("./main");
}
