# Open Beta legal changes — owner review only

These are new, unapproved candidate versions. Existing source documents, installed
legal metadata and acceptance history are unchanged. Nothing in this directory
opens registration or authorises installation, publication or Cloud operations.

Review all four exact texts and hashes in review-manifest.json. English is primary;
Romanian is the corresponding translation. The structural checks are not legal
approval or certified translation. The proposed registration/OAuth implementation
must match the statements before they are published.

Changes are limited to public Open Beta registration, optional Google authentication,
registration-pending identities, explicit Privacy acknowledgment, Google identity
processing and the seven-day review target for unfinished Google registrations.
The Terms sections2–5, existing rights/security text and sensitive-consent, Article9/10,
retention-exception and provider-managed photo deletion paragraphs are preserved.
No physical-erasure claim, new provider deadline or automatic three-month deletion
was introduced. Published provider terms do not establish which arrangements apply
to the owner's actual accounts; that review remains required.

## Pending implementation and owner decisions

- Current Google flow must not admit a pending identity to the dating application.
  Real birth date/adult validation, current Terms and Privacy acknowledgment must be
  committed server-side before profile/admission; onboarding and preference consent
  remain separate. Pending cleanup requires its own bounded implementation.
- Google sign-in may return basic profile metadata, including a profile-picture URL.
  It does not request Contacts/Gmail/Drive/Photos-library access and must not import
  Google profile pictures into a private gallery. Request basic identity scopes only.
- Complete the existing Article9/10 scope, provider-account/transfer and enforceable
  retention reviews. Preference consent does not solve unrelated sensitive moderation.
- Owner approval is still needed for these exact final texts. The prior approval of a
  photo-deletion technical contract is not approval of these legal versions.

## Guarded version transition (not executable)

The starting installed legal metadata uses the prior Terms/Privacy versions and the
Cloud schema baseline is63. A future reviewed transition must add the two new English
versions and atomically replace the active pair while keeping all previous IDs,
rows, acceptance references and histories. Romanian translations travel with the
public release artifact; do not add translation metadata rows unless the separately
reviewed schema requires them. Never overwrite an installed document version.

The old scripts/registration-release.mjs installer is for INITIAL legal registration
at ledger58, with an empty legal table. It is NOT a transition installer for this
baseline. Do not run it against production to replace existing metadata.

Install/verify the separately reviewed public-registration/OAuth migration with its
registration switch CLOSED. A version-transition operation needs a freshly pinned
baseline and separate owner approval; require closed Auth signup, closed backend
services, exact old active pair, no conflicting operations and unchanged application
preservation counts. New version insertion and active-pair replacement must be one
transaction. Independently verify both new hashes/versions, exactly one active row
per document type, all old rows and acceptance references preserved, unchanged ledger
and unchanged admission/service gates. On failure/uncertainty stop and reconcile
read-only; do not replay, delete historical rows or reopen registration automatically.

Production publication and activation remain separate authorisations. A frontend
release file or Google provider flag is never an admission authority.

Offline check:
`node docs/legal-drafts/open-beta-20261112/validate.mjs`
