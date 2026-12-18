#!/usr/bin/env node
// Revokes the development certificates that xcodebuild creates on every CI run
// (automatic signing with an App Store Connect API key, "Created via API").
// Without this they pile up until Apple's certificate limit stops the builds.
// Certificates created in Xcode on a Mac are not touched.
//
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (path to the .p8 file)
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH } = process.env;
if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY_PATH) {
  console.error("ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH are required");
  process.exit(1);
}

const API = "https://api.appstoreconnect.apple.com/v1";
const DEV_TYPES = ["DEVELOPMENT", "IOS_DEVELOPMENT", "MAC_APP_DEVELOPMENT"];
const MARKER = "created via api";

function token() {
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" });
  const body = b64({
    iss: ASC_ISSUER_ID,
    iat: now,
    exp: now + 600,
    aud: "appstoreconnect-v1",
  });
  const key = createPrivateKey(readFileSync(ASC_KEY_PATH));
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${body}.${sig.toString("base64url")}`;
}

async function call(method, path) {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(
      `${method} ${path}: HTTP ${res.status} ${await res.text()}`,
    );
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

const found = [];
let next = `/certificates?filter[certificateType]=${DEV_TYPES.join(",")}&limit=200`;
while (next) {
  const page = await call("GET", next);
  found.push(...(page?.data ?? []));
  next = page?.links?.next ?? null;
}

const ours = found.filter((c) => {
  const { name = "", displayName = "" } = c.attributes ?? {};
  return `${name} ${displayName}`.toLowerCase().includes(MARKER);
});

console.log(
  `${found.length} development certificates, ${ours.length} created by CI`,
);
for (const cert of ours) {
  await call("DELETE", `/certificates/${cert.id}`);
  const { name, serialNumber, expirationDate } = cert.attributes;
  console.log(`revoked ${name} (${serialNumber}, expires ${expirationDate})`);
}
