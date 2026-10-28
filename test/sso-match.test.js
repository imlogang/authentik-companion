import { describe, test } from "node:test";
import assert from "node:assert/strict";
import "../src/lib/sso-match.js";

describe("sso-match", () => {
  const { findSsoCandidate } = globalThis.authentikSsoMatch;
  const AUTH = "auth.example.com";
  const btn = (text, href = "", visible = true) => ({ text, href, visible });

  function pick(candidates) {
    const match = findSsoCandidate(candidates, AUTH);
    return match ? candidates[match.index].text : null;
  }

  test("prefers a link pointing at the authentik host", () => {
    assert.equal(
      pick([btn("Sign in with SSO", "https://app.example.com/oauth2/login"), btn("Continue", "https://auth.example.com/application/o/authorize/?client_id=x")]),
      "Continue",
    );
  });

  test("matches buttons that name authentik", () => {
    assert.equal(pick([btn("Log in"), btn("Login with authentik")]), "Login with authentik");
  });

  test("matches generic SSO wording", () => {
    assert.equal(pick([btn("Sign in"), btn("Sign in with SSO")]), "Sign in with SSO");
    assert.equal(pick([btn("Single Sign-On")]), "Single Sign-On");
    assert.equal(pick([btn("Login with OpenID Connect")]), "Login with OpenID Connect");
  });

  test("ignores other identity providers", () => {
    assert.equal(pick([btn("Sign in with Google", "https://app.example.com/oauth2/google")]), null);
    assert.equal(pick([btn("Continue with GitHub")]), null);
  });

  test("ignores plain login buttons and hidden elements", () => {
    assert.equal(pick([btn("Log in"), btn("Forgot password?")]), null);
    assert.equal(pick([btn("Sign in with SSO", "", false)]), null);
  });

  test("ignores long text blocks that happen to mention SSO", () => {
    assert.equal(pick([btn("Our product supports SSO for enterprise customers on every paid plan we offer")]), null);
  });

  test("accepts a login link to an OIDC endpoint", () => {
    assert.equal(pick([btn("Log in", "https://app.example.com/oidc/login")]), "Log in");
  });
});
