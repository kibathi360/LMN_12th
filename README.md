# Enkipai PPM — Installable Hospitality Maintenance Demo

**From a static Word ops sheet → a billable, installable Progressive Web App in one shot.**

## What this is

A fully functional **Planned Preventive Maintenance (PPM)** platform purpose-built for hotels.

- All 9 departments & ~140 assets from the original Enkipai Operations Sheet
- Live status engine (Overdue / Due this week / Due this month / On track) calculated against **2 August 2026**
- Interactive editing with localStorage persistence
- Service calendar, department filters, global search
- One-click CSV export for audits
- **Installable as a native-like app** (PWA) on desktop & mobile
- Offline-capable via service worker
- Pricing page showing Starter / Professional / Enterprise tiers

## How to run / install

### Option A — Instant local demo
1. Unzip `Enkipai_PPM_Installable_Demo.zip`
2. Open `hotel-ppm-demo/index.html` in Chrome / Edge / Safari
3. (Optional) Serve with any static server for full PWA install prompt:
   ```bash
   cd hotel-ppm-demo
   python3 -m http.server 8080
   # then visit http://localhost:8080
   ```
4. Click the **Install App** banner or use browser menu → “Install Enkipai PPM”

### Option B — Production-style
Deploy the folder to any static host (Netlify, Vercel, Cloudflare Pages, S3…).  
It is a pure static PWA — zero backend required for the demo.

## Key product features demonstrated

| Feature                    | Status in demo      |
|---------------------------|---------------------|
| Multi-department register | ✅                  |
| Automatic status / SLA    | ✅                  |
| Edit last/next/remarks    | ✅ (persists)       |
| Search + filter           | ✅                  |
| Service calendar          | ✅                  |
| Audit CSV export          | ✅                  |
| PWA install + offline     | ✅                  |
| Pricing / monetisation    | ✅ (mock)           |
| Role-based access         | Roadmap             |
| Multi-property / CMMS API | Roadmap             |
| Mobile push notifications | Roadmap             |

## Why this becomes billable software

- Hotels already pay for CMMS tools (Fiix, UpKeep, MaintainX, eMaint…).  
  Most of those are general-purpose. This is **hospitality-native** (room locks, pool plant, F&B extraction, guest-room appliances, fire systems, etc.).
- The original sheet already contains the pain: overdue items, missing fire hose reels, broken scrubber, licence gaps, safety recommendations.
- A SaaS version adds: multi-site, technician mobile app, work-order photos, spare-parts inventory, contractor portal, audit trails, SSO, and integrations with PMS / accounting.

**Suggested packaging**
- Starter $49/mo — single property, basic alerts
- Professional $149/mo — multi-property, offline mobile, API
- Enterprise — custom (white-label, on-prem, SLA)

## File map

```
hotel-ppm-demo/
├── index.html      # Shell + Tailwind + Chart.js
├── app.js          # All UI logic & status engine
├── data.js         # Normalized master asset list
├── manifest.json   # PWA manifest
├── sw.js           # Offline service worker
├── icon-*.png      # App icons
└── README.md
```

Built as a rapid prototype from the provided `.docx` operations sheet.  
Ready for further refinement into a production SaaS.

— Enkipai PPM Demo · August 2026
