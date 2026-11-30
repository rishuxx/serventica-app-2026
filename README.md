# SERVENTICA — Master Monorepo

Production-grade quick-commerce home services & on-demand workforce marketplace platform.

![Serventica Home Experience](docs/screenshots/serventica_hero_latest.png)

---

## 🚀 Latest Milestone: End-to-End Hyperlocal Ordering & Dynamic Dispatch Engine

We have successfully achieved **end-to-end service ordering and intelligent hyperlocal partner dispatching**:
- **Nearest Partner Discovery**: When a customer places a service booking, the dispatch engine queries the nearest active and verified partners within the geofenced radius.
- **Cascading Wave-Based Dispatch**: Orders are dispatched to the closest available specialist first. If the partner passes or times out, the engine automatically ripples to the next nearest partner in line, ensuring minimum customer wait times and zero unassigned order drops.
- **Real-Time Partner Tracking & Turn-by-Turn Navigation**: Mapbox live GPS navigation with real-time ETA updates, polyline routes, and dynamic status milestones (*Accepted → En Route → Arrived → In Progress → Completed*).
- **Secure 4-Digit Doorstep Start Code**: Verification OTP generated for every booking ensuring partner authorization before job commencement.
- **Graceful Error Handling & Fallbacks**: Polite amber-themed banners and intelligent `"Search Again for Partner"` capabilities if all regional specialists are temporarily occupied, replacing harsh generic error screens with refund clarity.
- **Cross-Platform iOS & Android Native Stability**: Hermes & Expo Go iOS polyfills, Mapbox mock shims for simulated environments, and universal font resolution.

---

## 📸 App Experience & Flow Gallery

### 1. Instant Hyperlocal Ordering & Matching
| 1. Customer Home (Instant Service) | 2. Booking Success Confirmation | 3. Cascading Partner Matching Wave |
| :---: | :---: | :---: |
| ![Customer Home](docs/screenshots/10_customer_home_instant_service.jpg) | ![Booking Successful](docs/screenshots/04_booking_successful_modal.png) | ![Matching Servs](docs/screenshots/05_matching_verified_servs_dispatch.jpg) |

### 2. Partner Acceptance & Turn-by-Turn Routing
| 4. Partner Wave Alert (Accept/Pass) | 5. Live Navigation & Route (Partner) | 6. Live Tracking on Customer Map |
| :---: | :---: | :---: |
| ![Partner Wave Alert](docs/screenshots/06_partner_incoming_dispatch_wave_accept.jpg) | ![Partner Navigation](docs/screenshots/07_partner_mapbox_live_turn_by_turn.jpg) | ![Customer Live Tracking](docs/screenshots/01_live_partner_tracking_route.jpg) |

### 3. Doorstep Handshake, Completion & Service History
| 7. Doorstep Start Code & Specialist Card | 8. Service Completed & Star Rating | 9. Account & Live Service Ticket |
| :---: | :---: | :---: |
| ![Doorstep Start Code](docs/screenshots/02_doorstep_start_code_assigned.png) | ![Service Completed](docs/screenshots/03_service_completed_rating.jpg) | ![Account Active Card](docs/screenshots/09_my_account_active_service_card.jpg) |

| 10. Completed Booking Receipts | 11. Upcoming Service Tickets | 12. Smart Cancellation & Instant Refund |
| :---: | :---: | :---: |
| ![Completed Ticket](docs/screenshots/12_booking_history_completed_ticket.jpg) | ![Upcoming Tickets](docs/screenshots/13_booking_history_upcoming_tickets.jpg) | ![Cancelled Refund](docs/screenshots/08_my_bookings_cancelled_refund.jpg) |

| 13. Category Showcase (Electrician) | 14. Promotional Seasonal Banners | 15. Slot Scheduling & Express Mode |
| :---: | :---: | :---: |
| ![Electrician Category](docs/screenshots/11_customer_home_electrician_category.jpg) | ![Promotional Banner](docs/screenshots/15_customer_home_promotional_banner.jpg) | ![Schedule Slot](docs/screenshots/14_review_booking_schedule_slot.jpg) |

---

## Overview & Architecture

### Customer App UI/UX Architecture
- **Adaptive Full-Width Top Hero**:
  - Immersive category-aware gradient backgrounds with curved bottom boundary (`borderBottomRadius: 36`).
  - Dynamic Hero asset matching selected category (AC & Appliances, Cleaning, Electrical, Plumbing, Painting).
- **Quick-Commerce Delivery Header**:
  - **Electric Delivery Timestamp**: Pure white electric bolt icon (`Zap`) with ETA calculation (`formattedETA`).
  - **Live Geolocation Fetching**: Automatically detects real device latitude/longitude with Android permissions, reverse-geocodes to neighborhood/city, and supports an interactive manual address picker modal.
  - **Profile & Quick Actions**: Compact account button and translucent frosted-glass search bar directly under the header.
- **Trigger-Driven Smooth Sticky Navigation Header**:
  - When scrolling past the hero section (`220px`), an `Animated.spring` physics driver slides the compact navigation header down smoothly and fully into place.
  - Returns smoothly off-screen with `Animated.timing` when scrolling back to the top.
  - Inherits the active category color theme and radial/linear SVG gradients with monochromatic category rail.
- **Modern Typography & Design System**:
  - **Lexend + Coolvetica Pairing**: Distinctive typography for headlines, cards, and branding titles; legible medium/regular fonts for descriptions and sub-labels.
- **Refined Bottom Navigation Bar**:
  - Elevated floating rounded panel (`borderRadius: 28`) in clean `#FFFFFF` with active tab indicators and smooth transitions.
- **Dynamic Promo & Service Showcase**:
  - Rotating promotional banners and seasonal campaigns.
  - Category-driven service cards with transparent pricing, ratings, and time estimates.
- **Interactive Home Catalog**:
  - **Serventica Originals**: Featured seasonal offerings with discount badges.
  - **3 Core Pillars**: Services, Repairs, and OnDemand cards.
  - **Basics Grid**: Quick-access essential services (AC Repair, Electrician, Plumbing, RO Filter, Inverter, Cleaning, Washing Machine).
  - **Integrated Real-Time Search**: Instant indexed search overlay matching services and categories across the entire catalog.

---

## Monorepo Applications
- `apps/customer`: React Native Customer Mobile App (Android & iOS)
- `apps/partner`: React Native Partner Mobile App (Android & iOS)
- `apps/admin`: Next.js Operations & Catalog Portal
- `apps/api`: NestJS Core Platform API & Dispatch Engine

## Shared Packages
- `packages/types`: Canonical TypeScript domain contracts
- `packages/validation`: Zod request schemas
- `packages/design-system`: Light Theme tokens, Lexend & Coolvetica typography
- `packages/api-client`: Standardized REST/Realtime client
- `packages/analytics`: Event taxonomy & analytics schema
- `packages/config`: Environment configuration contracts
- `packages/utils`: Currency, math & date formatters

---

## Development & Running Locally

### Prerequisites
- Node.js 18+
- React Native CLI & Android SDK (API 34+)
- Android Emulator or connected physical device via ADB / Wi-Fi

### Starting the Metro Bundler
```bash
npm start
```

### Running on Android
```bash
npm run android
```

> **Fast Refresh Rule**: Keep Metro running during UI work. Native rebuilds (`gradlew clean`) are not needed for React / styling updates.

---

## Database Migrations
Supabase migrations are managed under `supabase/migrations/`:
- `20260908000001_serventica_foundation.sql`: Core schema, auth, bookings, service catalog.
- `20260908000002_home_catalog_and_search.sql`: Real search indexing, home feed categories, banners, and basics.
- `20261129123000_bulletproof_hyperlocal_dispatch_engine.sql`: Geofenced nearest-partner cascading dispatch, status webhooks, and OTP verification engine.
