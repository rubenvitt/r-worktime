import type { NextConfig } from "next";

function csp(formAction: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    `form-action ${formAction}`,
  ].join("; ");
}

const nextConfig: NextConfig = {
  // Enable standalone output for Docker
  output: "standalone",

  // OpenTelemetry nicht bündeln: die Instrumentierungen hängen sich zur
  // Laufzeit in Module (Prisma) bzw. Diagnosekanäle (undici) ein und
  // erwarten je Paket genau eine Kopie.
  serverExternalPackages: [
    "@opentelemetry/api",
    "@opentelemetry/context-async-hooks",
    "@opentelemetry/core",
    "@opentelemetry/exporter-trace-otlp-proto",
    "@opentelemetry/instrumentation",
    "@opentelemetry/instrumentation-undici",
    "@opentelemetry/resources",
    "@opentelemetry/sdk-trace",
    "@prisma/instrumentation",
  ],

  // TypeScript 7 (native) does not expose the classic compiler API —
  // use the TypeScript CLI for type checking during builds instead.
  experimental: {
    useTypeScriptCli: true,
  },

  // Security headers configuration
  async headers() {
    return [
      {
        // Apply these headers to all routes
        source: "/:path*",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "Content-Security-Policy", value: csp("'self'") },
        ],
      },
      {
        // Die OAuth-Zustimmung leitet per Formular zum Client weiter
        // (claude.ai, Claude Code auf localhost); Chrome prüft form-action
        // auch für diese Weiterleitung.
        source: "/oauth/authorize",
        headers: [
          {
            key: "Content-Security-Policy",
            value: csp(
              "'self' https: http://localhost:* http://127.0.0.1:* http://[::1]:*",
            ),
          },
        ],
      },
    ];
  },

  // CORS configuration (restricting to same origin by default)
  async rewrites() {
    return [];
  },
};

export default nextConfig;
