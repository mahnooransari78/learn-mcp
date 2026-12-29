import { describe, expect, it } from "vitest";
import { testApp } from "./helpers";

const TIMEOUT = 30_000;

// Sign-out page tests. The actual sign-out functionality is provided by Better Auth's
// /api/auth/sign-out endpoint, which is not mocked in these tests (the test suite
// stubs out Better Auth routes). We test that our integration is correct: the page
// exists, has the right elements, and links to the right endpoint.
describe("sign out", () => {
  it("serves the sign-out page at /sign-out", async () => {
    const app = testApp();
    const request = new Request("http://localhost/sign-out", {
      method: "GET",
      headers: { host: "localhost" },
    });

    const response = await app(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");

    const html = await response.text();
    expect(html).toContain("Sign out");
    expect(html).toContain("You are currently signed in");
  }, TIMEOUT);

  it("includes a button that calls the Better Auth sign-out endpoint", async () => {
    const app = testApp();
    const request = new Request("http://localhost/sign-out", {
      method: "GET",
      headers: { host: "localhost" },
    });

    const response = await app(request);
    const html = await response.text();
    // Verify the JavaScript calls the correct endpoint
    expect(html).toContain("/api/auth/sign-out");
    expect(html).toContain("POST");
    expect(html).toContain("signout");
  }, TIMEOUT);

  it("redirects to sign-in after successful sign-out", async () => {
    const app = testApp();
    const request = new Request("http://localhost/sign-out", {
      method: "GET",
      headers: { host: "localhost" },
    });

    const response = await app(request);
    const html = await response.text();
    // Verify the JavaScript includes the redirect logic
    expect(html).toContain("location.href = '/sign-in'");
  }, TIMEOUT);

  it("includes a sign-out link on the sign-in page", async () => {
    const app = testApp();
    const request = new Request("http://localhost/sign-in", {
      method: "GET",
      headers: { host: "localhost" },
    });

    const response = await app(request);
    const html = await response.text();
    expect(html).toContain("/sign-out");
    expect(html).toContain("Already signed in?");
  }, TIMEOUT);

  it("includes a cancel button that returns to sign-in", async () => {
    const app = testApp();
    const request = new Request("http://localhost/sign-out", {
      method: "GET",
      headers: { host: "localhost" },
    });

    const response = await app(request);
    const html = await response.text();
    expect(html).toContain("cancel");
    expect(html).toContain("Cancel");
  }, TIMEOUT);
});
