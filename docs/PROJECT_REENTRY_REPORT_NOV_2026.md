# Serventica Ecosystem — Project Status & Partner App Re-entry Report

**Report Date:** November 13, 2026 (30-Day Project Status Re-entry)  
**Target Environments:**
- **Customer Mobile App:** `c:\dev\serventica-app` (Metro on port `8081`)
- **Delivery Partner App:** `c:\dev\serv-partner` (Metro on port `8082`)
- **Backend & Realtime API:** `c:\dev\serventica-app\apps\api` (NestJS Gateway & WebSocket Dispatch)
- **Supabase Cloud Engine:** Project `gzaihyhglxelrahoopju` (`Serventica-app-2026`)
- **Active Android Emulator:** `emulator-5554` (`Medium_Phone_API_36.0`)

---

## 1. Executive Summary

Welcome back! Over the preceding build cycles, the Serventica project transitioned from a standalone customer booking prototype into a **two-sided hyperlocal on-demand service ecosystem**.

A completely dedicated, production-grade **Delivery Partner App (`serv-partner`)** was scaffolded, designed, and fully integrated with the **Customer App (`serventica-app`)** through authoritative Supabase PostgreSQL RPCs, realtime channels, and Mapbox routing APIs.

### Live Emulator Status Right Now

Both applications are actively bundled and operational on the Android emulator:

```mermaid
flowchart LR
    subgraph Customer["Customer App (Port 8081)"]
        CA[Search & Browse] --> CH[Instant / Schedule Choice]
        CH --> CO[Cart & Checkout]
        CO --> CT[Live Road Tracking & OTP]
    end

    subgraph Supabase["Supabase Cloud & RPC Engine"]
        DISP[Wave Dispatch Engine]
        TRACK[Realtime Geotracking]
        SEC[4-Digit OTP Guard]
    end

    subgraph Partner["Partner App (Port 8082)"]
        PD[Online Duty Radar] --> PO[Wave Offer Popup]
        PO --> PA[Active Job & Mapbox HUD]
        PA --> PV[Doorstep OTP Verification]
    end

    Customer <-->|Instant Orders & WebSockets| Supabase
    Supabase <-->|Heartbeats & Job Lifecycle| Partner
```

---

## 2. Customer App (`serventica-app`) Status

The customer app has been verified running on Android with zero bundling errors.

![Customer App Live Screen](C:/Users/Rishu/.gemini/antigravity/brain/b74f0824-7848-4ece-a39b-016c09bf6774/customer_app_live.png)

### Core Modules Implemented & Active:
1. **Instant vs. Scheduled Strict Differentiation**:
   - Fixed service classification collisions: Scheduled services (e.g. Foam-Jet AC Repair, Washing Machine Deep Clean) never show instant badge/yellow card styling.
   - True instant services (*Helping Hand*, *Road Assistance*, *Express Laundry*, *Pack & Move*) trigger the 10-minute wave dispatch engine.
2. **Authoritative Pricing Engine**:
   - Replaced fragile client calculations with backend pricing rules.
   - Deduplicated booking line items and stopped ghost fee additions (e.g., eliminated rogue ₹48 base charges).
3. **Interactive Live Road Tracking (`InteractiveGoogleMap` & `LiveTrackingMap`)**:
   - Renders live Mapbox vector driving routes connecting customer address to incoming partner.
   - Shows authoritative 4-digit doorstep code (`verification_otp`) once the partner accepts.
4. **Production Scalability & Resilience**:
   - Token bucket and sliding window rate limiting.
   - Gzip compression, Helmet security headers, and WebSocket connection guards in NestJS backend.

---

## 3. Dedicated Partner App (`serv-partner`) Deep Dive

The Partner App is a standalone React Native / Expo application built inside `c:\dev\serv-partner` sharing design tokens with the core Serventica design system.

````carousel
![Partner Login Screen](C:/Users/Rishu/.gemini/antigravity/brain/b74f0824-7848-4ece-a39b-016c09bf6774/partner_login_live.png)
<!-- slide -->
![Partner Dashboard Radar](C:/Users/Rishu/.gemini/antigravity/brain/b74f0824-7848-4ece-a39b-016c09bf6774/partner_dashboard_live.png)
<!-- slide -->
![Mapbox Navigation Route](C:/Users/Rishu/.gemini/antigravity/brain/b74f0824-7848-4ece-a39b-016c09bf6774/partner_navigation_route.png)
````

### Key Screens & Capabilities:

| Screen / Feature | Location | Technical Implementation |
| :--- | :--- | :--- |
| **Partner Auth & Onboarding** | [`PartnerLoginScreen.tsx`](file:///c:/dev/serv-partner/src/screens/PartnerLoginScreen.tsx) | Phone + OTP verification with one-tap Instant Demo Login for active specialist **MD. Zohaib Khab**. |
| **Radar & Duty Dashboard** | [`PartnerDashboardScreen.tsx`](file:///c:/dev/serv-partner/src/screens/PartnerDashboardScreen.tsx) | Online/Offline toggle, live earnings counter (₹840.00), completed task count, operating base (Vikasnagar, Dehradun 40km), and animated wave radar pulse. |
| **Incoming Offer Popup** | [`IncomingOfferModal.tsx`](file:///c:/dev/serv-partner/src/components/dispatch/IncomingOfferModal.tsx) | High-priority overlay triggered via Supabase `dispatch_offers` realtime channel with 45s countdown timer, earnings preview, and distance. |
| **Active Job & Mapbox HUD** | [`ActiveJobScreen.tsx`](file:///c:/dev/serv-partner/src/screens/ActiveJobScreen.tsx) | End-to-end assignment manager with 5-stage stepper: `Accepted` -> `En Route` -> `Arrived` -> `In Progress` -> `Completed`. |
| **Fastest Route Polyline** | [`MapboxNavigationCard.tsx`](file:///c:/dev/serv-partner/src/components/navigation/MapboxNavigationCard.tsx) | Direct Mapbox Driving Directions API integration (`path-5+7C3AED(...)`), live turn maneuver HUD (`In 169m, Drive northwest`), and Google Maps intent launcher. |
| **Doorstep OTP Modal** | [`DoorstepOtpModal.tsx`](file:///c:/dev/serv-partner/src/components/dispatch/DoorstepOtpModal.tsx) | Security-hardened 4-digit PIN verification against PostgreSQL `verify_doorstep_otp` RPC with attempt limits (max 5) and error shake. |
| **Realtime Chat & SOS** | [`BookingChatModal.tsx`](file:///c:/dev/serv-partner/src/components/chat/BookingChatModal.tsx) | Low-latency in-app messaging between customer and partner using Supabase Realtime broadcast channels. |
| **Earnings & Payouts** | [`PartnerEarningsScreen.tsx`](file:///c:/dev/serv-partner/src/screens/PartnerEarningsScreen.tsx) | Weekly Wednesday auto-IMPS bank transfer tracker, tier incentives, and digital rate cards. |

---

## 4. Supabase Database & Migrations Summary

All critical database logic is version-controlled under [`supabase/migrations/`](file:///c:/dev/serventica-app/supabase/migrations):

1. **`20261015000001_hyperlocal_partner_discovery_and_scan_engine.sql`**:
   - Defines partner geographic proximity scanning using PostGIS / haversine calculations.
2. **`20261015000002_live_partner_dispatch_endpoints.sql`**:
   - Contains `get_partner_live_offers`, `accept_dispatch_offer`, `reject_dispatch_offer`.
3. **`20261015000004_serventica_master_tracking_otp_chat_policy.sql`**:
   - Cross-app security policies, chat channels, and active job lifecycle state machine.
4. **`20261015000010_fresh_unified_otp_pricing_instant_separation.sql`**:
   - Master migration providing `get_partner_active_job`, `verify_doorstep_otp`, and clean separation of instant orders.

---

## 5. How to Run & Test Both Apps

Both apps are configured to run side-by-side on the same machine without port conflicts:

```bash
# 1. Start Customer App (Port 8081)
cd c:\dev\serventica-app
npm run start
# App package: com.serventicaapp

# 2. Start Partner App (Port 8082)
cd c:\dev\serv-partner
npx expo start --port 8082
# App package: com.serventica.partner

# 3. Port Forwarding for Android Emulator
adb reverse tcp:8081 tcp:8081
adb reverse tcp:8082 tcp:8082
```

> [!TIP]
> Both apps are already running in background tasks. You can switch between apps on the emulator by pressing Android recent apps or running:
> - Launch Customer: `adb shell am start -n com.serventicaapp/.MainActivity`
> - Launch Partner: `adb shell am start -n com.serventica.partner/.MainActivity`
