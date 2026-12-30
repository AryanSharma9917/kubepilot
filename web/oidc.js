"";

// Tokens stay in module memory. Only a one-use PKCE verifier and state survive
// the redirect in sessionStorage; neither an ID token nor a password is stored.
let idToken = null;
let expiresAt = 0;
const pendingKey = "kubepilot-oidc-pending";

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function randomString() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function discovery() {
  const issuer = new URL(window.KUBEPILOT_OIDC.issuerPath, location.origin);
  const response = await fetch(new URL(".well-known/openid-configuration", `${issuer.href}/`));
  if (!response.ok) throw new Error("Identity provider discovery failed");
  const document = await response.json();
  if (document.issuer !== issuer.href.replace(/\/$/, "")) {
    throw new Error("Identity provider issuer mismatch");
  }
  return document;
}

export function getIdToken() {
  if (Date.now() >= expiresAt) idToken = null;
  return idToken;
}

export async function signIn() {
  const provider = await discovery();
  const verifier = randomString();
  const state = randomString();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  sessionStorage.setItem(pendingKey, JSON.stringify({
    verifier, state, returnTo: location.pathname + location.search + location.hash,
  }));
  const url = new URL(provider.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: window.KUBEPILOT_OIDC.clientId,
    redirect_uri: location.origin + location.pathname,
    scope: "openid email",
    state,
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: "S256",
  }).toString();
  location.assign(url.href);
}

export function signOut() {
  idToken = null;
  expiresAt = 0;
  sessionStorage.removeItem(pendingKey);
  location.assign(location.origin + location.pathname);
}

export async function initializeOidc() {
  if (!window.KUBEPILOT_OIDC) return false;
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (code) {
    const pending = JSON.parse(sessionStorage.getItem(pendingKey) || "null");
    sessionStorage.removeItem(pendingKey);
    history.replaceState(null, "", location.pathname);
    if (!pending || pending.state !== params.get("state")) {
      throw new Error("Identity provider state mismatch");
    }
    const provider = await discovery();
    const response = await fetch(provider.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code,
        redirect_uri: location.origin + location.pathname,
        client_id: window.KUBEPILOT_OIDC.clientId,
        code_verifier: pending.verifier,
      }),
    });
    if (!response.ok) throw new Error("Identity provider token exchange failed");
    const tokens = await response.json();
    idToken = tokens.id_token;
    expiresAt = Date.now() + Math.max(0, tokens.expires_in - 30) * 1000;
    history.replaceState(null, "", pending.returnTo);
  }
  return Boolean(getIdToken());
}
