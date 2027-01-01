// Security headers applied to all responses, except where more specific headers are set.
// These protect against common web vulnerabilities.

export interface SecurityHeadersOptions {
  // Whether to include Strict-Transport-Security (only for HTTPS deployments)
  includeHSTS: boolean;
}

export function getSecurityHeaders(options: SecurityHeadersOptions): Record<string, string> {
  const headers: Record<string, string> = {
    // Prevents the page from being embedded in frames/iframes (clickjacking protection)
    "X-Frame-Options": "DENY",

    // Prevents browsers from MIME-sniffing a response away from the declared content-type
    "X-Content-Type-Options": "nosniff",

    // Controls how much referrer information is sent with requests
    "Referrer-Policy": "no-referrer",

    // Disables some legacy browser features that could be abused
    "X-Permitted-Cross-Domain-Policies": "none",
  };

  // Only add HSTS when served over HTTPS (not on localhost)
  if (options.includeHSTS) {
    // Tells browsers to only access this site via HTTPS for the next year
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }

  return headers;
}

// Applies security headers to a response, preserving any existing headers
export function withSecurityHeaders(response: Response, options: SecurityHeadersOptions): Response {
  const securityHeaders = getSecurityHeaders(options);
  const headers = new Headers(response.headers);

  for (const [key, value] of Object.entries(securityHeaders)) {
    // Only set if not already present (allows route-specific overrides)
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
