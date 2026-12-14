// public/ assets referenced from JS must resolve against the deploy base so they
// load whether the app is served at "/" (dev, standalone) or "/play" (the
// one-project ratpool.example build). Vite already rewrites absolute /assets URLs in
// index.html and .css files, but not string literals in TS/JSX — those go
// through here. import.meta.env.BASE_URL always ends in "/".
export const assetUrl = (path: string): string =>
  import.meta.env.BASE_URL + path.replace(/^\/+/, "");
