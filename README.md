# SHIMOGY Investment Group Ltd

**Published & Maintained by:** SHIMOGY Investment Group Ltd (Kawempe Tula, Kampala, Uganda)  
**Contact:** shimogygroup@gmail.com | +256 752 259 416

---

## Overview

This repository houses the official digital platform for **SHIMOGY Investment Group Ltd**, unifying public investment offerings, client self-service accounts, role-scoped internal financial operations, real-time team & client messaging, and offline-capable Progressive Web App (PWA) support.

## Core Modules

- **Public Offerings & Client Onboarding (`index.html`, `investments.html`, `cycles.html`, `savings.html`, `loans.html`, `consultation.html`, `partnership.html`, `updates.html`)**
  - Browse vetted local business investment plans, community saving cycles, Current & Fixed (7% p.a.) savings accounts, and client financing.
  - Client registration with password validation, residential/product details, and direct submission to the Operations & Manager review pipeline.
- **Client Portal (`dashboard.html`)**
  - Secure client login, savings deposit & withdrawal requests, loan repayment countdowns, official `SHM-R-...` payment receipts, and real-time direct messaging with Leadership/Admin.
- **Role-Scoped Staff & Admin Operations Console (`admin.html`)**
  - Strict department isolation across **Operations**, **Manager**, **Finance**, **Tech & Marketing**, and **MD / Board Admin**:
    - **Operations:** Member onboarding (`UGX 0` opening accounts), transaction intake, and advisory enquiries.
    - **Manager:** Maker-Checker transaction approvals, account reviews, and campaign approvals.
    - **Finance:** Verified Cash Desk, Mobile Money, and Bank execution with immutable ledger entries and official receipt issuance.
    - **Tech & Marketing:** Website CMS banners, investment offerings, testimonials, news updates, and push broadcasts.
    - **MD / Board Admin:** Company-wide oversight, staff & administrator lifecycle management, audit log exports (CSV/JSON), controlled reversals, and live client support chat.
  - **Staff Group Chat & Board Room Hub:** Real-time department-scoped channels (`#general` + own department channel; `#leadership` restricted to MD/Admin) with live editing, deletion, attachments, and inter-department memos.

## Setup & Deployment

1. Copy `.env.example` to `.env` and configure your Supabase project credentials, strong `SESSION_SECRET` / `CSRF_SECRET`, and HTTPS settings.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build production assets:
   ```bash
   npm run build
   ```
4. Start the server:
   ```bash
   npm start
   ```

---

© SHIMOGY Investment Group Ltd. All rights reserved.
