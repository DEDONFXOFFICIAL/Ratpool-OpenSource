import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { installAppShell } from "./native/appShell";
import "./index.css";

// Inside the Android app: listen for the Google sign-in handoff before
// anything renders. A no-op on the website.
void installAppShell();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
