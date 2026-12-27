# Closed pilot record

Copy this sheet to the private release log for each candidate. Keep the
host restricted to approved testers via VPN or an access gateway. The app
allows registration. A DNS name alone does not restrict access.

## Before invitations

- [ ] Record the candidate SHA, previous SHA, HTTPS origin, owner and test date.
- [ ] Check that an unauthorised device cannot open registration. Check
      the certificate on an authorised device without bypassing TLS warnings.
- [ ] Use independent secrets and storage. Confirm SMTP credentials are
      configured and the real sender is approved. Keep Mailpit disabled.
- [ ] Run check.sh and record the status codes. Confirm database and
      metrics ports are unreachable from the client network.
- [ ] Restore a backup to a separate project, compare a known attachment,
      check cross-account denial, rehearse rollback and return to candidate.
- [ ] Obtain approval for the recipient list and test messages before sending.

## Device checks

Repeat with one approved test mailbox per platform. Record OS and browser
versions, pass or fail, and the step where a failure occurred.

| Step | iOS Safari | Android Chrome |
| --- | --- | --- |
| Register and follow the real confirmation link | Pending | Pending |
| Sign out, reset password, sign in and complete 2FA | Pending | Pending |
| Create a subject and task with a deadline, find it in calendar | Pending | Pending |
| Set a reminder, sign out, open the email link and return to the correct task after sign-in | Pending | Pending |
| Export ZIP, check attachment, delete the account and verify the other session loses access | Pending | Pending |

## During the pilot

At the start and end of each session record aggregate failures by route
template, latency, mail outcomes and queue counts. Use the private metrics
listener. Record whether each participant completed the flow and ask which
step was confusing and what they expected. Omit email addresses, task
contents, links containing tokens, authentication codes and raw traces.

Pause invitations on data loss, cross-account access, repeated readiness
failure or failed recovery. Preserve the affected release and backup,
restrict access, investigate and repeat the failed checks before resuming.

## Local rehearsal of ffa8069

The isolated Docker stack used Caddy on HTTPS loopback, a dedicated
PostgreSQL database and Mailpit. All 13 existing Chromium scenarios passed.
The opt-in reminder journey passed on Chromium and WebKit, including the
Pixel 5 and iPhone 13 profiles. Both emulated runs completed a confirmation
and a reminder through Mailpit, followed by export and account deletion.

The edge returned 404 for probes and metrics. Stopping PostgreSQL left
liveness at 200 and changed readiness to 503. Readiness recovered after
restart. The restore drill compared ownership, attachment path, length and
bytes in a new project. Switching API and edge images from ffa8069 back
to b84fd6f and forward again preserved the control record. Both versions
use the same schema.

This rehearsal leaves hosted TLS, real mail delivery, physical devices,
participant invitations and feedback pending.
