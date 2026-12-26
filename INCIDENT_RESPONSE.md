# Incident response

## Open critical incident

A Telegram bot credential existed in three historical Git paths. Treat it as compromised. The inactive export is removed from the working tree. The status of the bot at Telegram and any previously imported workflows is unknown. This finding alone does not prove that anyone used it.

1. The bot owner should use [Telegram's BotFather controls](https://core.telegram.org/bots/features) to revoke the token and retire the unused bot. Disable any external webhook or forgotten automation associated with the old credential. Record independent provider confirmation and time. Do not test the old token against Telegram.
2. Preserve restricted, redacted evidence. Review provider activity, workflow execution history, data recipients and copies in forks, artifacts and clones. Identify any exposed phone or location data. Escalate suspected personal-data exposure for legal and safety review. Do not send incident details through public issues.
3. Revoke before cleaning history. An authorized administrator should enable secret scanning, push protection and required CI. Review [GitHub's sensitive-data removal procedure](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).
4. Obtain explicit approval before any history rewrite. Freeze merges and inventory branches, tags, forks, pull requests and local work. Keep an encrypted, access-restricted mirror and test its recovery. In a separate disposable clone use git-filter-repo in sensitive-data-removal mode. Remove the obsolete workflow path and use a protected replacement file outside the repository for affected documentation. Preserve unrelated text. Never put credentials on a command line.
5. Verify the candidate mirror with redacted Gitleaks and the historical scanner, compare refs and file counts, and obtain approval for any shared-ref update. Coordinate cached ref cleanup with GitHub. Collaborators should reclone and reapply reviewed changes from clean patches. Never merge old branches back. No rewrite, forced push or remote replacement was performed.

## Rotation scope

| Category | Response |
|---|---|
| Historical Telegram credential | Confirmed historical exposure. Immediate revocation pending |
| Enrollment and worker secrets | Rotate if disclosed or copied to an untrusted environment. Revoke affected sessions and synchronize worker bindings before resuming |
| Plivo, Twilio, n8n management, private webhook URLs, ORS and Pinecone | Check access logs and grants. Rotate any exposed values, restrict service scope, validate callbacks and disable unused credentials |
| DATA_KEY, BACKUP_KEY, Android Keystore | Never overwrite an active key blindly. Test decrypt and re-encrypt procedures in isolation. Escrow previous recovery keys until approved backup expiry. Device key loss can make protected local data inaccessible |
| GitHub access, host and TLS credentials, Play upload and signing keys | Review account history and access roles. Follow provider recovery and key upgrade procedures for any compromise. Never ship private keys |

No other category was confirmed compromised by the limited pattern scan. No rotations were verified.

## Location or delivery incident

Limit new invitations and dispatches at the approved control point. Protect active travellers from losing service without warning. Use direct calling when status is unknown. Revoke affected invitations and installation sessions through authenticated controls when safe. Avoid bulk deletion. Reconcile queued and accepted carrier events to prevent duplicate alerts. Reopen after a synthetic end-to-end verification, privileged-access review and owner approval. Record timing, scope, recovery decisions and follow-up without identifying users.
