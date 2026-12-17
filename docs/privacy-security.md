# Privacy & Security Documentation

**Fertility Tracker — POPIA Alignment & Security Checklist**

Version: 1.0
Last Updated: 2026-12-17
Owner: Lane B (Auth/Security)

---

## 1. POPIA (Protection of Personal Information Act) Alignment

### 1.1 Lawful Processing (Section 11)
- **Consent**: Explicit opt-in during registration; granular consent for each data category
- **Contractual Necessity**: Processing required to provide fertility tracking service
- **Legitimate Interest**: Security monitoring, abuse prevention, service improvement

### 1.2 Data Minimisation (Section 13)
- Only collect data necessary for fertility tracking:
  - Cycle dates, flow intensity, symptoms, mood
  - BBT readings, cervical mucus observations
  - AI-generated insights (aggregated, privacy-safe)
- No collection of: location, contacts, health insurance, medical records

### 1.3 Purpose Limitation (Section 14)
- Data used only for:
  - Cycle prediction and fertile window calculation
  - Personal health insights
  - Service provision (auth, sync, notifications)
- **Never used for**: advertising, profiling, third-party sharing

### 1.4 Data Quality (Section 15)
- User-controlled data entry with validation
- Edit/delete capabilities for all personal data
- Automated data integrity checks

### 1.5 Openness (Section 16)
- Privacy policy accessible at registration
- Clear data processing notices in-app
- Data export shows exactly what is stored

### 1.6 Security Safeguards (Section 19)
See Section 2 for technical implementation.

### 1.7 Data Subject Rights (Sections 23-25)
| Right | Implementation |
|-------|----------------|
| Access | Full JSON/CSV export (FT-026) |
| Rectification | Profile/email/password update endpoints |
| Erasure | Complete account + data deletion (FT-027) |
| Restriction | Discreet mode, quick lock (FT-025) |
| Portability | Standardised JSON export format |
| Objection | Opt-out of AI insights, notifications |

### 1.8 Cross-Border Transfer (Section 72)
- **No cross-border transfers** — all data stored locally (IndexedDB)
- Optional cloud sync requires explicit consent and uses E2E encryption

### 1.9 Retention (Section 14)
- Auth data: retained while account active + 30 days post-deletion
- Fertility data: retained while account active, purged on deletion
- Logs: 90 days rolling, no PII

---

## 2. Security Controls Implementation

### 2.1 Authentication (FT-022, FT-023)
| Control | Implementation |
|---------|----------------|
| Password Hashing | PBKDF2-SHA256, 100k iterations, per-user salt |
| Session Management | JWT-like tokens + rotating refresh tokens |
| Account Lockout | 5 failed attempts → 15 min lockout |
| Rate Limiting | 10 req/15min per endpoint per IP/email |
| Password Policy | 12+ chars, 4 char classes |
| Email Verification | Required before full access |
| Secure Password Reset | Time-limited tokens (1hr), single-use |

### 2.2 Authorization & Access Control (FT-024)
| Control | Implementation |
|---------|----------------|
| Route Guards | Client-side + server-side validation |
| Ownership Checks | All fertility queries scoped to `userId` |
| Session Validation | Sliding window, idle timeout (24hr) |
| Concurrent Sessions | Max 5 per user, LRU eviction |
| Privilege Escalation Prevention | No admin endpoints, no cross-user access |

### 2.3 Data Protection (FT-025, FT-026, FT-027)
| Control | Implementation |
|---------|----------------|
| Encryption at Rest | IndexedDB (browser-managed), optional E2E for cloud |
| Encryption in Transit | HTTPS-only, HSTS, secure cookies |
| Data Minimisation | No unnecessary fields collected |
| Pseudonymisation | Export anonymisation option |
| Secure Deletion | Cascade delete with verification |
| Privacy Controls | Quick lock, blur on background, discreet mode |

### 2.4 Input Validation & Sanitisation (FT-032)
| Control | Implementation |
|---------|----------------|
| Payload Limits | 1MB max request size |
| String Length Limits | 10k chars default |
| XSS Prevention | HTML sanitisation, CSP headers |
| SQL Injection Prevention | No SQL (IndexedDB), parameterised queries |
| Dangerous Pattern Detection | Script tags, event handlers, JS URLs |

### 2.5 Monitoring & Logging (FT-031)
| Control | Implementation |
|---------|----------------|
| Structured Logging | JSON format with request IDs |
| Sensitive Field Redaction | 20+ field patterns auto-redacted |
| Error Tracking | Stack traces captured, no PII in logs |
| Audit Trail | Auth events, data exports, deletions |

### 2.6 Abuse Protection (FT-034)
| Control | Implementation |
|---------|----------------|
| Brute Force Protection | IP + user-based lockout |
| Credential Stuffing Detection | Threshold-based alerting |
| Rate Limiting | Per-endpoint, per-IP, per-user |
| Suspicious Pattern Detection | Failed login velocity monitoring |

---

## 3. Security Checklist

### 3.1 Pre-Deployment
- [ ] All environment variables validated (FT-033)
- [ ] HTTPS enforced with valid TLS certificate
- [ ] CSP headers configured
- [ ] Secure cookie flags set (HttpOnly, Secure, SameSite)
- [ ] HSTS preload submitted
- [ ] Dependency audit passed (`npm audit`)
- [ ] SAST scan completed
- [ ] Penetration test scheduled

### 3.2 Authentication
- [ ] PBKDF2 iteration count ≥ 100,000
- [ ] Session tokens cryptographically random (256-bit)
- [ ] Refresh token rotation implemented
- [ ] Password reset tokens single-use, 1hr expiry
- [ ] Email verification required
- [ ] Account lockout after 5 failures
- [ ] Concurrent session limit enforced

### 3.3 Authorization
- [ ] All API endpoints check session validity
- [ ] All data queries filtered by `userId`
- [ ] No IDOR vulnerabilities (tested)
- [ ] Admin functions non-existent or properly guarded

### 3.4 Data Handling
- [ ] Export includes all user data categories
- [ ] Export available in JSON and CSV
- [ ] Deletion cascades to all fertility entities
- [ ] Deletion verified with post-deletion audit
- [ ] Privacy controls functional (lock, blur, discreet)

### 3.5 Input Validation
- [ ] All endpoints validate content-type
- [ ] Payload size limits enforced
- [ ] String length limits enforced
- [ ] Enum validation on all categorical fields
- [ ] Date format validation (ISO 8601)
- [ ] XSS payloads rejected
- [ ] SQL injection patterns rejected

### 3.6 Logging & Monitoring
- [ ] Structured logging enabled
- [ ] Sensitive fields redacted in logs
- [ ] Error tracking configured
- [ ] Alerting on abuse detection
- [ ] Log retention policy documented

### 3.7 Infrastructure
- [ ] Environment variables validated at startup
- [ ] Secrets not in source control
- [ ] Dependencies pinned, vulnerabilities monitored
- [ ] Security headers implemented
- [ ] Backup/DR plan documented

### 3.8 Incident Response
- [ ] Breach notification procedure (72hr POPIA)
- [ ] Data subject request procedure (30 days)
- [ ] Rollback plan for auth changes
- [ ] Communication templates prepared

---

## 4. Threat Model Summary

### 4.1 Assets
| Asset | Classification | Risk Level |
|-------|----------------|------------|
| Fertility cycle data | Special Personal Info (Health) | Critical |
| Authentication credentials | Credentials | Critical |
| Session tokens | Access Control | High |
| AI insight data | Derived Personal Info | Medium |
| Device fingerprints | Pseudonymous | Low |

### 4.2 Key Threats & Mitigations
| Threat | Likelihood | Impact | Mitigation |
|--------|------------|--------|------------|
| Credential stuffing | Medium | High | Rate limiting, abuse detection, lockout |
| Session hijacking | Low | High | Short session TTL, rotation, secure flags |
| XSS via user input | Low | Medium | Sanitisation, CSP, output encoding |
| Data exfiltration | Low | Critical | Local-first, no API data export without auth |
| Unauthorised data access | Low | Critical | Ownership checks, route guards |
| Brute force | Medium | High | Rate limiting, progressive delays |
| Insider threat | Low | Critical | No admin access, audit logs |

---

## 5. Compliance Evidence

### 5.1 POPIA Section Mapping
| POPIA Section | Requirement | Implementation Reference |
|---------------|-------------|-------------------------|
| 11 | Lawful processing | Auth flow, consent UI |
| 12 | Special personal info | Health data handling |
| 13 | Data minimisation | Schema design, FT-032 |
| 14 | Purpose limitation | No analytics/advertising |
| 15 | Data quality | User-editable, validation |
| 16 | Openness | Privacy policy, in-app notices |
| 17 | Security safeguards | Section 2 controls |
| 18 | Data breach notification | Incident response plan |
| 19-22 | Data subject rights | FT-026, FT-027, FT-025 |
| 72 | Cross-border transfers | Local-first architecture |

### 5.2 GDPR Alignment (for international users)
- Lawful basis documented
- DPIA completed for health data
- DPO designated (security lead)
- Processor agreements for any third parties
- 72-hour breach notification procedure

---

## 6. Security Testing Requirements

### 6.1 Unit Tests (FT-036)
- [ ] Auth: register, login, logout, refresh
- [ ] Auth: password reset, email verification
- [ ] Auth: rate limiting, lockout
- [ ] Route guards: protected/unprotected
- [ ] Export: JSON/CSV format, completeness
- [ ] Deletion: cascade, verification

### 6.2 Integration Tests
- [ ] Full auth flow E2E
- [ ] Offline → online sync
- [ ] Duplicate submission prevention
- [ ] Concurrent session handling

### 6.3 Security Tests
- [ ] OWASP Top 10 coverage
- [ ] Auth bypass attempts
- [ ] IDOR testing
- [ ] XSS payload testing
- [ ] Rate limit bypass testing
- [ ] Token replay testing

---

## 7. Maintenance & Updates

### 7.1 Regular Reviews
- Monthly: Dependency updates, vulnerability scan
- Quarterly: Threat model review, penetration test
- Annually: POPIA compliance audit, policy updates

### 7.2 Incident Response Triggers
- Any confirmed data breach
- Successful auth bypass
- Abuse protection critical alerts
- Dependency vulnerability CVSS ≥ 7.0

---

## 8. Appendices

### 8.1 Data Flow Diagram
```
User → HTTPS → Auth Service → IndexedDB (local)
                    ↓
            Fertility State Manager → IndexedDB (local)
                    ↓
            Export Service → JSON/CSV → User Download
                    ↓
            Deletion Service → Cascade Remove → Verification
```

### 8.2 Key Files
| File | Purpose |
|------|---------|
| `src/auth/auth.ts` | Core authentication logic |
| `src/auth/storage.ts` | Storage adapters (memory, IndexedDB) |
| `src/auth/route-guards.ts` | Route protection & ownership |
| `src/auth/privacy-controls.ts` | Quick lock, blur, discreet mode |
| `src/auth/export-service.ts` | JSON/CSV export |
| `src/auth/deletion-service.ts` | Cascade account deletion |
| `src/auth/reminder-service.ts` | Notification scheduling |
| `src/auth/retry-utils.ts` | Idempotency, retry, background sync |
| `src/auth/offline-queue.ts` | Offline queue, sync status |
| `src/auth/structured-logger.ts` | Logging with redaction |
| `src/auth/input-validation.ts` | Sanitisation, payload limits |
| `src/auth/env-validation.ts` | Startup env validation |
| `src/auth/rate-limiter.ts` | Rate limiting, abuse protection |
| `src/state/manager.ts` | Fertility state with ownership |

### 8.3 Configuration Constants
```typescript
// Auth defaults (src/auth/auth.ts)
passwordMinLength: 12
maxFailedAttempts: 5
lockoutDurationMs: 15min
sessionDurationMs: 30min
refreshTokenDurationMs: 7days
maxConcurrentSessions: 5
sessionIdleTimeoutMs: 24hr

// Rate limits
auth: 10 req/15min
ai-proxy: 30 req/min

// Payload limits
maxPayloadSizeBytes: 1MB
maxStringLength: 10k
```

---

*Document maintained by Lane B. Review quarterly or after security incidents.*