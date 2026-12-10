# Security Policy

## 1. Zero-Telemetry & Data Sovereignty

**LabCut** is architected as a **100% local-first, zero-server web application**.

- **No Image Uploads:** Every uploaded photo, raw RGBA pixel buffer, CIELAB cache, manual brush mask, and exported PNG/JPEG/WebP/PDF/ZIP archive exists exclusively in the user's browser memory (Canvas 2D + dedicated ES Web Worker). No pixel data is ever transmitted over the network.
- **Zero External Runtime Dependencies:** All typography (`@fontsource-variable/*`), icons (`lucide-react` / inline SVGs), and image processing logic are self-hosted and bundled into the static `dist/` output. There are zero Google Fonts CDN links, zero third-party script tags, and zero analytics or error-reporting beacons.
- **Zero Secrets or Backend API Keys:** LabCut requires no server credentials, database connections, or external API tokens to run in development or production.
- **Deterministic Local Storage Scope:** Only non-sensitive UI preferences are stored in `localStorage` (`labcut-theme`, `labcut-lang`, `labcut-show-shortcuts`, `labcut-export-default-enabled`, `labcut-export-config`). No image payloads or filenames are persisted to storage.

---

## 2. Content Security Policy (CSP) & Edge Security Headers

Production static deployments (such as Cloudflare Pages) enforce strict browser isolation via [`public/_headers`](public/_headers):

```http
/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
```

### Security Controls Enforced

| Directive / Header | Enforcement Purpose |
|---|---|
| `default-src 'self'` | Blocks all unexpected cross-origin resource loads by default. |
| `script-src 'self'` | Zero `'unsafe-inline'` or `'unsafe-eval'` script execution. Pre-paint theme initialization is externalized to `/public/theme-init.js`. |
| `img-src 'self' blob: data:` | Permits only same-origin assets and local browser-generated cutout/preview `blob:` and `data:` URLs. |
| `font-src 'self'` | Restricts font loading strictly to self-hosted WOFF2 bundles. |
| `worker-src 'self' blob:` | Restricts Web Worker execution to the bundled local PDI worker. |
| `connect-src 'self'` | Prevents any exfiltration `fetch`/`XHR`/WebSocket calls to third-party origins. |
| `object-src 'none'; frame-ancestors 'none'` | Disables legacy plugin surfaces and prevents clickjacking embeds. |
| `COOP: same-origin` + `COEP: require-corp` | Enables full cross-origin process isolation in modern browsers. |
| `Referrer-Policy: no-referrer` | Prevents referrer leakage across navigation boundaries. |

---

## 3. Supported Versions

| Version | Supported | Notes |
|---|---|---|
| `1.0.x` | Yes | Current release branch (`main`); receives security & browser-compatibility patches. |
| `< 1.0.0` | No | Pre-release prototypes; upgrade to `v1.0.0` or newer. |

---

## 4. Reporting a Vulnerability

If you discover a security issue (such as a CSP bypass, XSS vector in filename/metadata handling, unsafe file-decoding behavior, or supply-chain vulnerability in a dependency):

1. **Do not open a public GitHub issue** with exploit details before coordinated triage.
2. Report privately via **GitHub Security Advisories** on the repository (`Security → Advisories → Report a vulnerability`) or contact the maintainer (**RxSaturn**) directly through their GitHub profile.
3. Include:
   - Affected version / commit SHA and browser environment (OS + browser version).
   - Minimal reproduction steps or proof-of-concept payload (e.g., crafted image/filename).
   - Potential impact assessment.

### Response Targets
- **Initial acknowledgment:** within **48 hours**.
- **Triage & severity assessment:** within **5 business days**.
- **Fix & coordinated disclosure:** prioritized for critical/high-impact issues with credit to the reporter unless anonymity is requested.
