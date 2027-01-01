# Roadmap

- [ ] Waiver landing/page/home section: rebuild from the reference (mj0d6/Ri) using src/assets/rifans-waiver-hero-2026.jpg.asset.json (uploaded, not wired yet)
- [ ] Waiver form per reference (products, attachments, consents, blue signature) posting multipart to /api/public/fn/guest-waiver; schema + file sniffing ready in src/lib/guest-waiver.ts; DB columns added (attachments, signature_path, signed_at, consent_*); route not switched yet; files go to private bucket `uploads` under guest-waiver/<id>/
- [ ] Admin GuestWaiverRequests: show consents, signature and attachment links via /api/public/uploads
- [ ] Mobile typography/gutter unification in src/rifans.css (.rf-app scope, 10px gutter, 15/14/12px, exclude A4 documents)
- [ ] Tests (handler with mocks) + Playwright at 320/375/390/430/768/1440
(blocked: workspace credits ran out)
