# Provider verification — 11 November 2026

Evidence review, not owner approval, a contract signature or hosted-installation authority. Public provider statements are distinguished from Beyuno account evidence below. No provider was contacted or setting changed.

## Supabase

The current [DPA](https://supabase.com/legal/customer-resources/data-processing-addendum), dated 1 August 2026, forms part of the service agreement. It incorporates EU SCCs, including controller-to-processor Module Two; accepting the agreement has the effect of signing the SCCs. Its annex expressly contemplates special-category data; that does not supply Beyuno's lawful basis. Section 11 addresses return/deletion after agreement expiry, with a 30-day return-request period, not individual-photo erasure timing.

The [residency FAQ](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq), dated 6 October 2026, places database, Auth, Storage objects and backups in the selected region. Support, operational metadata and CDN delivery can extend outside it. The primary processor is ordinarily in Singapore, with US affiliate support; marketplace arrangements differ. Database retention follows the active project; the published project-deletion window is 30 days, backups are plan-dependent, and exact log retention requires applicable plan/provider evidence. None establishes physical erasure of one deleted photo.

Read-only project metadata verified `exampleprojectrefabc` region `eu-central-1` (Frankfurt), healthy, on this review. No user records or credentials were read. The [current subprocessor list](https://supabase.com/legal/subprocessor-list/October-12-2026.pdf) includes AWS and US support/service processors; a processor's incorporation country is not proof that every database copy is hosted there.

## Netlify

The [Self-Serve Agreement](https://www.netlify.com/pdf/self-serve-subscription-agreement.pdf/), updated 4 November 2026, section 6.5 incorporates the [DPA](https://www.netlify.com/pdf/netlify-dpa.pdf), updated 9 June 2026. The DPA covers self-service and enterprise arrangements unless superseded. Section 14 uses DPF for covered transfers, with SCC Modules Two/Three where DPF does not apply; certification coverage/status must not be inferred solely from the clause. Section 12 requires deletion under service capabilities/policies after termination but supplies no universal numeric backup/object-erasure deadline.

The [Trust Center](https://www.netlify.com/trust-center/) lists US infrastructure subprocessors and makes its detailed retention/deletion summary available on authenticated request. The public inventory is broader than the services Beyuno uses; not every listed processor receives Beyuno content. The [function-log documentation](https://docs.netlify.com/build/functions/logs/) describes at least 24 hours of activity, extending to seven days on some plans; UI visibility is not proof of physical purge. Actual function region, account plan, edge delivery paths and applicable internal retention remain account/provider facts, not verified by repository configuration.

The [security documentation](https://docs.netlify.com/manage/security/overview/) confirms global infrastructure and points to the Trust Center for network locations. No EU-only processing representation is justified.

## Resend

The [DPA](https://resend.com/legal/dpa), updated 31 December 2025, is incorporated on signup; SCC Module Two applies to controller-to-processor restricted transfers. Exhibit A gives an account-termination deletion window of 90 days and describes sensitive transferred data as not applicable. Existing safety-email code sends a generic account-update notice/link, not report narratives or conversation evidence (`scripts/safety-email-boundary.mjs`, `scripts/serverless/free-email.mjs`). Keep that boundary, including Auth email templates.

The [GDPR documentation](https://resend.com/security/gdpr/) says the standard DPA applies on every plan, with an account-downloadable signed copy. Stored email/log data is US-based regardless of sending region. Free/Pro/Scale retain email/log data 30 days; backups persist seven days. Earlier deletion of a sent email needs account-owner support contact with email IDs, not an individual-email deletion API. Ordinary API sending excludes Anthropic, but anti-abuse sampling uses the listed TypeSafe processor. These statements do not prove erasure of a particular email or override the contractual termination window. The [subprocessor list](https://resend.com/legal/subprocessors), updated 5 November 2026, supplies the current vendors.

## Exact unresolved account facts and owner action

Confirm that these are the standard self-service accounts, without superseding contracts; retain the applicable agreement/DPA versions and account evidence privately. No paid plan or bespoke DPA is inherently required by the published standard terms. Obtain the existing Netlify retention/deletion summary through its Trust Center, and record actual function region/plan and Supabase plan/log/backup controls. Save Resend's already-executed account DPA and applicable plan evidence; sending from Europe does not resolve US storage. No request has been sent on the owner's behalf.

For each necessary non-EEA flow, record recipient, purpose, minimum data, mechanism and coverage. Where SCCs apply, complete the transfer assessment using actual processing/access and supplementary measures; published SCC availability alone is not a completed assessment. Where relying on DPF, check the official entity's current coverage through the [US government directory](https://www.dataprivacyframework.gov/list); the dynamic directory did not expose a verifiable entity record in this session. Do not report independent DPF certification verification.

Missing internal photo/backup purge timing remains disclosed uncertainty, not evidence of failure or a newly invented beta deadline. Application-accessible deletion still requires all existing migration63 evidence, fencing and cleanup conditions. Provider contractual assurances are never substituted for the original independently verified physical-erasure predicate.
